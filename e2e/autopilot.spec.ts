import { expect, test, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";

/** Autopilot: its settings, what an idea says about it, and the worker writing a post with the OpenAI-compatible mock. */
const MOCK = process.env.E2E_AI_MOCK_URL;
test.skip(!MOCK, "needs E2E_AI_MOCK_URL (web and worker must use <mock>/openai/v1 as OPENAI_API_URL)");

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from autopilot_rules`;
    await sql`delete from ai_keys`;
    await sql`delete from ai_connections`;
    await sql`delete from rate_limit_counters where bucket = 'ai-suggest'`;
    await sql`delete from notifications where kind like 'autopilot.%'`;
    await sql`delete from ideas`;
    await sql`delete from writing_skills`;
    await sql`delete from social_posts`;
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
    for (const [network, name] of [
      ["x", "Gridora on X"],
      ["instagram", "Gridora pictures"],
    ] as const) {
      const [account] = await sql`
        insert into social_accounts (network, target_kind, external_id, name, handle, status)
        values (${network}, 'profile', ${`e2e-${network}`}, ${name}, '@gridora_e2e', 'connected') returning id`;
      await sql`insert into social_account_apps (account_id, app_slug) values (${account!.id}, 'e2e-gridora')`;
    }
    await sql`insert into writing_skills (name, instructions) values ('Shop owner how-to', 'Start with the problem.')`;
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

const place = (page: Page, name: string) => page.getByTestId("autopilot-place").filter({ hasText: name });
const form = (page: Page) => page.getByRole("form", { name: "Autopilot settings for Gridora" });
const notice = (page: Page) => page.getByTestId("autopilot-notice");
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const shot = (name: string) => ({
  path: `test-results/autopilot/${test.info().project.name}-${name}.png`,
  fullPage: true,
});

async function openForm(page: Page) {
  await page.goto("/plan/autopilot");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Set up: Gridora" }).click();
  await expect(form(page)).toBeFocused();
}

const inDays = (n: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(
    new Date(Date.now() + n * 86_400_000),
  );
const addIdea = (text: string, day: string) =>
  withDb(
    (sql) =>
      sql`insert into ideas (text, app_slug, kind, planned_on, planned_exact) values (${text}, 'e2e-gridora', 'social', ${day}, true)`,
  );
async function openIdea(page: Page, text: string) {
  await page.goto("/plan");
  await page.waitForLoadState("networkidle");
  await page.getByTestId("idea").getByRole("button", { name: text, exact: true }).click();
  return page.getByTestId("idea-panel").getByTestId("idea-autopilot");
}

test("without a key the page says what is missing and where to get it", async ({ page }) => {
  await page.goto("/plan");
  await page.getByRole("link", { name: "Autopilot", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("Autopilot");
  await expect(page.getByText("Connect an AI provider first.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Set up/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings#ai");
});

test("Autopilot is set up for an app, changed and switched off", async ({ page }) => {
  await connectKey(page);
  await openForm(page);
  // Approval is the start, and a network that needs a picture cannot be chosen.
  await expect(form(page).getByRole("radio", { name: /It waits for approval/ })).toBeChecked();
  await expect(form(page).getByRole("checkbox", { name: /Gridora pictures/ })).toBeDisabled();
  await form(page).getByRole("button", { name: "Switch on Autopilot" }).click();
  await expect(form(page).getByRole("alert")).toHaveText("Choose at least one account to post to.");

  await form(page)
    .getByRole("checkbox", { name: /Gridora on X/ })
    .check();
  await form(page).getByLabel("Write the post").selectOption("3");
  await form(page).getByLabel("Writing skill").selectOption({ label: "Shop owner how-to" });
  await form(page).getByRole("button", { name: "Switch on Autopilot" }).click();
  await expect(notice(page)).toHaveText("Autopilot is on for Gridora.");
  await expect(form(page)).toHaveCount(0);
  const row = place(page, "Gridora");
  await expect(row).toContainText(
    "Posts to Gridora on X (X). Every planned idea, 3 days before. Posts wait for approval. Follows the skill Shop owner how-to. Writes with ChatGPT (OpenAI), set up by you.",
  );

  await page.getByRole("button", { name: "Change: Gridora" }).click();
  await expect(form(page).getByLabel("Write the post")).toHaveValue("3");
  await form(page).getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Change: Gridora" })).toBeFocused();
  await page.keyboard.press("Enter");
  await form(page)
    .getByRole("radio", { name: /Only ideas you choose/ })
    .check();
  await form(page)
    .getByRole("radio", { name: /It goes out without approval/ })
    .check();
  await form(page).getByRole("button", { name: "Save changes" }).click();
  await expect(row).toContainText("Only ideas you choose, 3 days before. Posts go out without approval.");

  await page.getByRole("button", { name: "Switch off: Gridora" }).click();
  await expect(notice(page)).toContainText("Autopilot is off for Gridora.");
  await expect(row.getByText("Off", { exact: true })).toBeVisible();
  expect(await withDb((sql) => sql`select app_slug, enabled from autopilot_rules`)).toEqual([
    { app_slug: "e2e-gridora", enabled: false },
  ]);
});

test("an idea can be left out and taken in again", async ({ page }) => {
  await connectKey(page);
  await openForm(page);
  await form(page)
    .getByRole("checkbox", { name: /Gridora on X/ })
    .check();
  await form(page).getByRole("button", { name: "Switch on Autopilot" }).click();
  await expect(notice(page)).toHaveText("Autopilot is on for Gridora.");
  await addIdea("Spring stocktake", "2028-03-14");

  const part = await openIdea(page, "Spring stocktake");
  await expect(part).toContainText(
    "Autopilot writes the post on Sun 12 March 2028. It then waits for approval.",
  );
  await part.getByRole("button", { name: "Leave this idea out" }).click();
  await expect(page.getByTestId("plan-notice")).toHaveText("Autopilot leaves this idea out.");
  const again = await openIdea(page, "Spring stocktake");
  await expect(again).toContainText("Autopilot does not write this idea.");
  await again.getByRole("button", { name: "Let Autopilot write it" }).click();
  await expect(page.getByTestId("plan-notice")).toHaveText("Autopilot will write this idea.");
  expect(await withDb((sql) => sql`select autopilot from ideas`)).toEqual([{ autopilot: null }]);
});

test("the worker writes a planned idea, and the post waits for approval", async ({ page }) => {
  // The worker looks for ideas once a minute.
  test.setTimeout(200_000);
  await connectKey(page);
  await openForm(page);
  await form(page)
    .getByRole("checkbox", { name: /Gridora on X/ })
    .check();
  await form(page).getByRole("button", { name: "Switch on Autopilot" }).click();
  await expect(notice(page)).toHaveText("Autopilot is on for Gridora.");
  await addIdea("Count stock", inDays(1));

  const state = () =>
    withDb(async (sql) => (await sql`select autopilot_state from ideas`)[0]?.autopilot_state as string);
  await expect.poll(state, { timeout: 130_000 }).toBe("written");
  const [post] = await withDb(
    (sql) =>
      sql`select status, main_text, to_char(scheduled_at at time zone 'Europe/Berlin', 'YYYY-MM-DD') as day from social_posts`,
  );
  expect(post).toMatchObject({ status: "waiting_approval", day: inDays(1) });
  expect(String(post!.main_text)).not.toBe("");

  await page.goto("/queue");
  await expect(page.getByText(String(post!.main_text).slice(0, 40)).first()).toBeVisible();
  expect(
    await withDb((sql) => sql`select message from notifications where kind = 'autopilot.written'`),
  ).toEqual([{ message: expect.stringContaining('Autopilot wrote a post for "Count stock". Approve it') }]);
});

test("a refused key publishes nothing and says why, and the idea can be tried again", async ({ page }) => {
  test.setTimeout(200_000);
  await connectKey(page, "sk-mock-nocredit");
  await openForm(page);
  await form(page)
    .getByRole("checkbox", { name: /Gridora on X/ })
    .check();
  await form(page).getByRole("button", { name: "Switch on Autopilot" }).click();
  await expect(notice(page)).toHaveText("Autopilot is on for Gridora.");
  await addIdea("Count stock", inDays(1));
  const state = () =>
    withDb(async (sql) => (await sql`select autopilot_state from ideas`)[0]?.autopilot_state as string);
  await expect.poll(state, { timeout: 130_000 }).toBe("failed");
  expect(await withDb((sql) => sql`select id from social_posts`)).toHaveLength(0);

  const part = await openIdea(page, "Count stock");
  await expect(part).toContainText(
    "Autopilot wrote no post. The ChatGPT (OpenAI) account has no credit left or has reached its spending limit.",
  );
  await page.screenshot(shot("failed"));
  expect(await seriousViolations(page)).toEqual([]);
  expect(await fits(page)).toBe(true);
  await part.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("plan-notice")).toHaveText("Autopilot will write this idea.");
});

for (const theme of THEMES)
  test(`no serious accessibility problems and no sideways scroll in ${theme} mode`, async ({ page }) => {
    await connectKey(page);
    await openInTheme(page, "/plan/autopilot", theme);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Set up: Gridora" }).click();
    await form(page)
      .getByRole("checkbox", { name: /Gridora on X/ })
      .check();
    await page.screenshot(shot(`${theme}-form`));
    expect(await seriousViolations(page), "form").toEqual([]);
    expect(await fits(page)).toBe(true);
    await form(page).getByRole("button", { name: "Switch on Autopilot" }).click();
    await expect(notice(page)).toHaveText("Autopilot is on for Gridora.");
    await page.screenshot(shot(`${theme}-on`));
    expect(await seriousViolations(page), "list").toEqual([]);
    expect(await fits(page)).toBe(true);
  });
