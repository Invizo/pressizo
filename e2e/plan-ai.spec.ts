import { expect, test, type Page } from "@playwright/test";
import { withDb } from "./db";
import { THEMES, openInTheme, seriousViolations } from "./axe";

/** Drafting a planned idea with a writing skill, against the OpenAI-compatible mock (see ai-writing.spec.ts). */
const MOCK = process.env.E2E_AI_MOCK_URL;
test.skip(!MOCK, "needs E2E_AI_MOCK_URL (the web server must use <mock>/openai/v1 as OPENAI_API_URL)");

const SKILL = "Start with the problem in one sentence.";

type Logged = { path: string; body?: { input?: string; instructions?: string; model?: string } };
const responseCalls = async (): Promise<Logged[]> => {
  const res = await fetch(`${MOCK}/control/requests?service=openai`);
  const all = (await res.json()) as { requests?: Logged[] } | Logged[];
  return (Array.isArray(all) ? all : (all.requests ?? [])).filter((r) => r.path === "/v1/responses");
};

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from ai_keys`;
    await sql`delete from ai_connections`;
    await sql`delete from ideas`;
    await sql`delete from writing_skills`;
    await sql`delete from social_posts`;
    await sql`delete from posts where app_slug like 'e2e-%'`;
    await sql`delete from social_account_apps`;
    await sql`delete from social_accounts where external_id like 'e2e-%'`;
    await sql`delete from apps where slug like 'e2e-%'`;
  });
}

test.beforeEach(async () => {
  await fetch(`${MOCK}/control/reset`, { method: "POST" });
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled, social_enabled, in_site) values ('e2e-gridora', 'Gridora', true, true, true)`;
    const [account] = await sql`
      insert into social_accounts (network, target_kind, external_id, name, handle, status)
      values ('x', 'profile', 'e2e-x', 'Gridora on X', '@gridora_e2e', 'connected') returning id`;
    await sql`insert into social_account_apps (account_id, app_slug) values (${account!.id}, 'e2e-gridora')`;
    const [skill] = await sql`
      insert into writing_skills (name, instructions) values ('Shop owner how-to', ${SKILL}) returning id`;
    await sql`insert into ideas (text, app_slug, skill_id, planned_on, planned_exact)
      values ('Spring stocktake', 'e2e-gridora', ${skill!.id}, '2028-03-14', true)`;
  });
});
test.afterAll(clean);

async function connectKey(page: Page) {
  await page.goto("/settings");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Provider", { exact: true }).selectOption("openai");
  await page.getByLabel("OpenAI API key").fill("sk-mock-e2e");
  await page.getByRole("button", { name: "Check and connect key" }).click();
  await expect(page.locator("#ai").getByText("Connected", { exact: true })).toBeVisible();
  await withDb((sql) => sql`update ai_keys set model = 'mock-model'`);
}

/** The idea opens in the side panel from its card. */
const openIdea = (page: Page) =>
  page.getByTestId("idea").getByRole("button", { name: "Spring stocktake", exact: true }).click();

async function openPanel(page: Page) {
  await page.goto("/plan?view=board&month=2028-03");
  await page.waitForLoadState("networkidle");
  await openIdea(page);
  await page.getByTestId("idea-panel").getByRole("button", { name: "Draft with AI" }).click();
  return page.getByTestId("draft-with-ai");
}

const socialPosts = () =>
  withDb(
    (sql) => sql`select p.status, p.main_text, to_char(p.scheduled_at at time zone 'UTC', 'YYYY-MM-DD') as day
                 from social_posts p`,
  );

test("an idea with a skill becomes a social draft that is scheduled on its planned day", async ({ page }) => {
  await connectKey(page);
  const panel = await openPanel(page);
  await panel.getByRole("radio", { name: "Social post" }).check();
  await expect(panel.getByRole("checkbox", { name: /Gridora on X/ })).toBeChecked();
  const instruction = panel.getByTestId("draft-sent-instruction");
  await expect(instruction).toContainText(SKILL);
  await expect(instruction).toContainText("at most 280 characters");
  const [shownInstruction, shownText] = [
    await instruction.textContent(),
    await panel.getByTestId("draft-sent-text").textContent(),
  ];
  expect(await responseCalls()).toHaveLength(0);

  // One call, carrying exactly what the panel showed.
  await panel.getByRole("button", { name: "Send and draft" }).click();
  await expect(panel.getByRole("heading", { name: "Check the draft" })).toBeVisible();
  const calls = await responseCalls();
  expect(calls).toHaveLength(1);
  expect(calls[0]!.body!.instructions).toBe(shownInstruction);
  expect(calls[0]!.body!.input).toBe(shownText);

  // The answer alone saves nothing. The person changes it and schedules it.
  expect(await socialPosts()).toEqual([]);
  await panel.getByLabel("Post text").fill("Count your stock before spring.");
  await panel.getByRole("radio", { name: /Schedule it/ }).check();
  await panel.getByRole("button", { name: "Save and schedule" }).click();
  await expect(page.getByTestId("plan-notice")).toContainText("Saved and scheduled for Tue 14 March 2028");
  expect(await socialPosts()).toEqual([
    { status: "queued", main_text: "Count your stock before spring.", day: "2028-03-14" },
  ]);
  await openIdea(page);
  await expect(
    page.getByTestId("idea-panel").getByRole("link", { name: "Open the social post" }),
  ).toBeVisible();
});

test("the model is chosen in the panel, from a menu that closes on its own", async ({ page }) => {
  await connectKey(page);
  await withDb((sql) => sql`update ai_keys set model = null`);
  const panel = await openPanel(page);
  await expect(panel.getByRole("button", { name: "Send and draft" })).toBeDisabled();
  const menu = page.getByRole("dialog", { name: "Choose a model" });
  await panel.getByRole("button", { name: "Choose a model" }).click();
  await expect(menu.getByRole("option")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Choose a model" }).click();
  await menu.getByRole("option", { name: "mock-model-large" }).click();
  await panel.getByRole("button", { name: "Send and draft" }).click();
  await expect(panel.getByRole("heading", { name: "Check the draft" })).toBeVisible();
  expect((await responseCalls())[0]!.body!.model).toBe("mock-model-large");
});

test("a blog draft arrives as title, description and text, and is kept as a hidden post", async ({
  page,
}) => {
  await connectKey(page);
  const panel = await openPanel(page);
  await panel.getByRole("radio", { name: "Blog post" }).check();
  await panel.getByRole("button", { name: "Send and draft" }).click();
  await expect(panel.getByRole("heading", { name: "Check the draft" })).toBeVisible();
  await expect(panel.getByLabel("Title")).toHaveValue("Spring stocktake");
  await expect(panel.getByLabel("Description")).toHaveValue(/Spring stocktake/);
  await expect(panel.getByRole("textbox", { name: "Post text" })).toContainText("Spring stocktake");
  expect(await withDb((sql) => sql`select id from posts where app_slug = 'e2e-gridora'`)).toHaveLength(0);

  await panel.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByTestId("plan-notice")).toHaveText("Draft saved.");
  expect(await withDb((sql) => sql`select title, status from posts where app_slug = 'e2e-gridora'`)).toEqual([
    { title: "Spring stocktake", status: "hidden" },
  ]);
  await openIdea(page);
  await expect(
    page.getByTestId("idea-panel").getByRole("link", { name: "Open the blog post" }),
  ).toBeVisible();
});

test("without a connected key the panel sends nothing and points to Settings", async ({ page }) => {
  await openPanel(page);
  await expect(page.getByRole("heading", { name: "Connect your own key first" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings#ai");
  expect(await responseCalls()).toHaveLength(0);
});

for (const theme of THEMES) {
  test(`the panel has no serious accessibility problems and no sideways scroll (${theme})`, async ({
    page,
  }) => {
    await connectKey(page);
    await openInTheme(page, "/plan?view=board&month=2028-03", theme);
    await page.waitForLoadState("networkidle");
    await openIdea(page);
    await page.getByTestId("idea-panel").getByRole("button", { name: "Draft with AI" }).click();
    const panel = page.getByTestId("draft-with-ai");
    await panel.getByRole("radio", { name: "Social post" }).check();
    expect(await seriousViolations(page), "what is sent").toEqual([]);
    await panel.getByRole("button", { name: "Send and draft" }).click();
    await expect(panel.getByRole("heading", { name: "Check the draft" })).toBeVisible();
    expect(await seriousViolations(page), "the draft").toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
