import { expect, test, type Locator, type Page } from "@playwright/test";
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
    // The tests share one member, and together they ask more often than one person may.
    await sql`delete from rate_limit_counters where bucket = 'ai-suggest'`;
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

async function connectKey(page: Page, key = "sk-mock-e2e") {
  await page.goto("/settings");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Provider", { exact: true }).selectOption("openai");
  await page.getByLabel("OpenAI API key").fill(key);
  await page.getByRole("button", { name: "Check and connect key" }).click();
  await expect(page.locator("#ai").getByText("Connected", { exact: true })).toBeVisible();
  await withDb((sql) => sql`update ai_keys set model = 'mock-model'`);
}

/** The idea opens in the side panel from its card. */
const openIdea = (page: Page) =>
  page.getByTestId("idea").getByRole("button", { name: "Spring stocktake", exact: true }).click();

/** From the side panel to the screen that writes the idea, with the full text chosen. */
async function openPanel(page: Page) {
  await page.goto("/plan?view=board&month=2028-03");
  await page.waitForLoadState("networkidle");
  await openIdea(page);
  await page.getByTestId("idea-panel").getByRole("button", { name: "Draft with AI" }).click();
  const panel = page.getByTestId("draft-with-ai");
  await panel.getByRole("radio", { name: /Write the full text/ }).check();
  return panel;
}

/** From the Write button of the card to an outline that has arrived. */
async function openOutline(page: Page) {
  await page.goto("/plan");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Write Spring stocktake" }).click();
  await expect(page.locator("h1")).toHaveText("Spring stocktake");
  await expect(page.locator("h1")).toBeFocused();
  const panel = page.getByTestId("draft-with-ai");
  await expect(panel.getByRole("radio", { name: /Draft an outline/ })).toBeChecked();
  await panel.getByRole("button", { name: "Send and draft" }).click();
  await expect(panel.getByRole("heading", { name: "Check the outline" })).toBeFocused();
  return panel;
}

const heading = (panel: Locator, n: number) => panel.getByLabel(`Heading ${n}`, { exact: true });
const ideaTexts = () =>
  withDb(async (sql) =>
    (await sql`select text from ideas order by created_at, text`).map((r) => String(r.text)),
  );
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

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
  await panel.getByText("What is sent", { exact: true }).click();
  await expect(instruction).toBeVisible();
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

test("the text is written from the outline as the person changed it", async ({ page }) => {
  await connectKey(page);
  const panel = await openOutline(page);
  expect((await responseCalls())[0]!.body!.instructions).toMatch(/^Write an outline/);
  await expect(heading(panel, 1)).toHaveValue("Open with Spring stocktake");
  await expect(panel.getByLabel("Note for heading 1")).toHaveValue("Say why it matters.");

  // Change a heading, move the last one up, remove one and add another. The keyboard stays with the change.
  await heading(panel, 1).fill("Why count in spring");
  await panel.getByRole("button", { name: "Move up heading 3" }).click();
  await expect(heading(panel, 2)).toHaveValue("Close");
  await panel.getByRole("button", { name: "Remove heading 3" }).click();
  await expect(heading(panel, 2)).toBeFocused();
  await panel.getByRole("button", { name: "Add a heading" }).click();
  await expect(heading(panel, 3)).toBeFocused();
  await page.keyboard.type("What to do on Monday");

  await panel.getByText("What is sent", { exact: true }).click();
  const shown = await panel.getByTestId("draft-sent-text").textContent();
  await panel.getByRole("button", { name: "Write the text from this outline" }).click();
  await expect(panel.getByRole("heading", { name: "Check the draft" })).toBeFocused();
  const calls = await responseCalls();
  expect(calls).toHaveLength(2);
  const sent = calls[1]!.body!.input!;
  expect(sent).toBe(shown);
  const order = ["Why count in spring", "Close", "What to do on Monday"].map((h) => sent.indexOf(h));
  expect(
    order.every((at, i) => at > (order[i - 1] ?? -1)),
    `${order}`,
  ).toBe(true);
  expect(sent).not.toContain("Show how");
  // The person can go back to the outline, and nothing was saved on the way.
  await panel.getByRole("button", { name: "Back to the outline" }).click();
  await expect(heading(panel, 1)).toHaveValue("Why count in spring");
  expect(await ideaTexts()).toEqual(["Spring stocktake"]);
  expect(await withDb((sql) => sql`select id from posts where app_slug = 'e2e-gridora'`)).toHaveLength(0);
});

test("an outline kept for later is there when the idea is written again", async ({ page }) => {
  await connectKey(page);
  const panel = await openOutline(page);
  await heading(panel, 1).fill("Why count in spring");
  await panel.getByRole("button", { name: "Keep the outline for later" }).click();
  await expect(page.getByTestId("plan-notice")).toHaveText("Outline kept with the idea.");
  await expect(page.getByTestId("idea")).toBeFocused();
  expect((await ideaTexts())[0]).toContain("- **Why count in spring**");

  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Write Spring stocktake" }).click();
  await expect(panel.getByRole("heading", { name: "Check the outline" })).toBeVisible();
  await expect(heading(panel, 1)).toHaveValue("Why count in spring");
  await expect(heading(panel, 3)).toHaveValue("Close");
  expect(await responseCalls()).toHaveLength(1);

  // The screen has its own address, so Back returns to the plan.
  await expect(page).toHaveURL(/write=/);
  await page.goBack();
  await expect(page.getByTestId("plan-stages")).toBeVisible();
});

test("a stopped request returns to the choice and keeps nothing", async ({ page }) => {
  await connectKey(page, "sk-mock-slow");
  const panel = await openPanel(page);
  await panel.getByRole("button", { name: "Send and draft" }).click();
  await expect(panel.getByRole("status")).toContainText("Waiting for ChatGPT (OpenAI)");
  await panel.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(panel.getByRole("status")).toHaveText("Stopped. Nothing was kept.");
  await expect(panel.getByRole("radio", { name: /Write the full text/ })).toBeChecked();
  expect(await socialPosts()).toEqual([]);
  expect(await withDb((sql) => sql`select id from posts where app_slug = 'e2e-gridora'`)).toHaveLength(0);
  expect(await ideaTexts()).toEqual(["Spring stocktake"]);
});

test("a refused request says why and can be tried again", async ({ page }) => {
  await connectKey(page, "sk-mock-ratelimit");
  const panel = await openPanel(page);
  await panel.getByRole("button", { name: "Send and draft" }).click();
  await expect(panel.getByRole("heading", { name: "No draft" })).toBeFocused();
  await expect(panel.getByRole("alert")).not.toBeEmpty();
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(panel.getByRole("button", { name: "Send and draft" })).toBeVisible();
});

test("of the ideas suggested for a theme only the ticked ones are added", async ({ page }) => {
  await connectKey(page);
  await page.goto("/plan");
  await page.waitForLoadState("networkidle");
  const opener = page.getByRole("button", { name: "Suggest ideas" });
  await opener.click();
  const panel = page.getByTestId("suggest-ideas");
  const theme = panel.getByLabel("What should they be about?");
  await expect(theme).toBeFocused();

  // Without a theme nothing is sent.
  await panel.getByRole("button", { name: "Find ideas" }).click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Write a theme first, so the ideas have something to be about.",
  );
  await expect(theme).toBeFocused();
  expect(await responseCalls()).toHaveLength(0);

  await theme.fill("stock counts");
  await panel.getByLabel("App", { exact: true }).selectOption("e2e-gridora");
  await panel.getByText("What is sent", { exact: true }).click();
  const shown = await panel.getByTestId("draft-sent-text").textContent();
  await panel.getByRole("button", { name: "Find ideas" }).click();
  await expect(panel.getByRole("checkbox")).toHaveCount(3);
  expect((await responseCalls())[0]!.body!.input).toBe(shown);
  await expect(panel.getByRole("button", { name: "Tick an idea to add it" })).toBeDisabled();
  expect(await ideaTexts()).toHaveLength(1);

  // Closing the panel does not lose the answer.
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();

  await panel.getByRole("checkbox", { name: /Start with stock counts/ }).check();
  await panel.getByRole("checkbox", { name: /A checklist for stock counts/ }).check();
  await panel.getByRole("button", { name: "Add 2 to the plan" }).click();
  await expect(page.getByTestId("plan-notice")).toHaveText("2 ideas added.");
  await expect(page.getByTestId("idea")).toHaveCount(3);
  const texts = (await ideaTexts()).join("\n");
  expect(texts).toContain("Start with stock counts");
  expect(texts).toContain("A checklist for stock counts");
  expect(texts).not.toContain("Mistakes in");
});

test("stopping the search for ideas brings the theme back", async ({ page }) => {
  await connectKey(page, "sk-mock-slow");
  await page.goto("/plan");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Suggest ideas" }).click();
  const panel = page.getByTestId("suggest-ideas");
  const theme = panel.getByLabel("What should they be about?");
  await theme.fill("stock counts");
  await panel.getByRole("button", { name: "Find ideas" }).click();
  await panel.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(theme).toBeFocused();
  await expect(theme).toHaveValue("stock counts");
  expect(await ideaTexts()).toHaveLength(1);
});

test("without a connected key the panel sends nothing and points to Settings", async ({ page }) => {
  await page.goto("/plan?view=board&month=2028-03");
  await page.waitForLoadState("networkidle");
  await openIdea(page);
  await page.getByTestId("idea-panel").getByRole("button", { name: "Draft with AI" }).click();
  await expect(page.getByRole("heading", { name: "Connect an AI provider first" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings#ai");
  expect(await responseCalls()).toHaveLength(0);
});

for (const theme of THEMES) {
  test(`the panel has no serious accessibility problems and no sideways scroll (${theme})`, async ({
    page,
  }) => {
    const shot = (name: string) =>
      page.screenshot({
        path: `test-results/plan/${test.info().project.name}-${theme}-${name}.png`,
        fullPage: true,
      });
    await connectKey(page);
    await openInTheme(page, "/plan?view=board&month=2028-03", theme);
    await page.waitForLoadState("networkidle");
    await openIdea(page);
    await page.getByTestId("idea-panel").getByRole("button", { name: "Draft with AI" }).click();
    const panel = page.getByTestId("draft-with-ai");
    await panel.getByRole("radio", { name: "Social post" }).check();
    await shot("ask");
    await panel.getByText("What is sent", { exact: true }).click();
    expect(await seriousViolations(page), "what is sent").toEqual([]);
    await panel.getByRole("button", { name: "Send and draft" }).click();
    await expect(panel.getByRole("heading", { name: "Check the outline" })).toBeVisible();
    await shot("outline");
    expect(await seriousViolations(page), "the outline").toEqual([]);
    expect(await noSidewaysScroll(page), "the outline").toBe(true);
    await panel.getByRole("button", { name: "Write the text from this outline" }).click();
    await expect(panel.getByRole("heading", { name: "Check the draft" })).toBeVisible();
    await shot("draft");
    expect(await seriousViolations(page), "the draft").toEqual([]);
    expect(await noSidewaysScroll(page), "the draft").toBe(true);

    await panel.getByRole("button", { name: "Discard" }).click();
    await page.getByRole("button", { name: "Suggest ideas" }).click();
    const ideas = page.getByTestId("suggest-ideas");
    await ideas.getByLabel("What should they be about?").fill("stock counts");
    expect(await seriousViolations(page), "the theme").toEqual([]);
    await ideas.getByRole("button", { name: "Find ideas" }).click();
    await ideas.getByRole("checkbox").first().check();
    await shot("suggested");
    expect(await seriousViolations(page), "the suggested ideas").toEqual([]);
    expect(await noSidewaysScroll(page), "the suggested ideas").toBe(true);
  });
}
