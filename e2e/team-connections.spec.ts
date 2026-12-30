import { expect, test, type Browser, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { csrfTokensOf, withDb } from "./db";
import { resetSignInLimits, signInThroughUi } from "./signin-helpers";

/** What one person connects, the team uses. Needs the AI mock, as `ai-writing.spec.ts` does. */
const MOCK = process.env.E2E_AI_MOCK_URL;
test.skip(!MOCK, "needs E2E_AI_MOCK_URL (the web server must use <mock>/openai/v1 as OPENAI_API_URL)");

const EDITOR = "team-editor@example.com";
const MANAGER = "team-manager@example.com";
const ACCOUNT = "Company page e2e";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from ai_keys`;
    await sql`delete from ai_connections`;
    await sql`delete from social_posts`;
    await sql`delete from social_accounts where external_id like 'e2e-%'`;
    await sql`delete from members where email in (${EDITOR}, ${MANAGER})`;
    await sql`delete from apps where slug = 'e2e-team'`;
  });
}

test.beforeEach(async () => {
  await fetch(`${MOCK}/control/reset`, { method: "POST" });
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled, social_enabled, in_site) values ('e2e-team', 'Team app', true, true, true)`;
    await sql`insert into social_accounts (network, target_kind, external_id, name, handle, status, company)
      values ('x', 'profile', 'e2e-company', ${ACCOUNT}, '@company_e2e', 'connected', true)`;
    for (const [email, name, key] of [
      [EDITOR, "Edda", "editor"],
      [MANAGER, "Mika", "social_manager"],
    ] as const) {
      const [role] = await sql`select id from roles where built_in_key = ${key}`;
      await sql`insert into members (email, name, role_id, app_scope) values (${email}, ${name}, ${role!.id}, ${["e2e-team"]})`;
    }
  });
});
test.afterAll(clean);

async function as(browser: Browser, baseURL: string | undefined, email: string): Promise<Page> {
  await resetSignInLimits();
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await signInThroughUi(page, email);
  return page;
}

test("an Editor writes with the provider an Owner connected, until the Owner stops sharing it", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/settings");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Provider", { exact: true }).selectOption("openai");
  await page.getByLabel("OpenAI API key").fill("sk-mock-e2e");
  await expect(page.getByLabel("Share with the team")).toBeChecked();
  await page.getByRole("button", { name: "Check and connect key" }).click();
  await expect(page.locator("#ai").getByText("Connected", { exact: true })).toBeVisible();
  await withDb((sql) => sql`update ai_keys set model = 'mock-model'`);

  const editor = await as(browser, baseURL, EDITOR);
  for (const theme of THEMES) {
    await openInTheme(editor, "/settings", theme);
    await expect(editor.locator("#ai")).toContainText("You write with ChatGPT (OpenAI)");
    await expect(editor.locator("#ai").getByRole("textbox")).toHaveCount(0);
    await expect(editor.locator("#ai").getByRole("button")).toHaveCount(0);
    expect(await seriousViolations(editor)).toEqual([]);
  }

  await editor.goto("/compose");
  await editor.waitForLoadState("networkidle");
  await editor.getByRole("checkbox", { name: new RegExp(ACCOUNT) }).check();
  await editor.getByLabel("Post text").fill("Stock levels stay in step.");
  const help = editor.getByRole("button", { name: "Writing help", exact: true }).first();
  if (await help.isVisible()) await help.click();
  await editor.getByTestId("ai-main").getByRole("button", { name: "Rewrite", exact: true }).click();
  await expect(editor.getByText("with the key of your team")).toBeVisible();
  await editor.getByRole("button", { name: "Send", exact: true }).filter({ hasText: "Send" }).click();
  await expect(editor.getByRole("button", { name: "Replace the whole text" })).toBeVisible();

  await page.getByLabel("Share with the team").uncheck();
  await expect(page.getByText("is only yours again").first()).toBeVisible();
  await editor.goto("/settings");
  await expect(editor.locator("#ai")).toContainText("Ask an Owner");
  await editor.context().close();
});

test("a Social manager limited to one app sees the company account, and cannot change it", async ({
  browser,
  baseURL,
}) => {
  const manager = await as(browser, baseURL, MANAGER);
  await openInTheme(manager, "/accounts", THEMES[0]!);
  await expect(manager.getByText(ACCOUNT).first()).toBeVisible();
  await expect(manager.getByText("Somebody who works on every app can change it.").first()).toBeVisible();
  await expect(manager.getByRole("button", { name: /^(Pause|Disconnect)/ })).toHaveCount(0);
  expect(await seriousViolations(manager)).toEqual([]);

  const [account] = await withDb(
    (sql) => sql`select id from social_accounts where external_id = 'e2e-company'`,
  );
  const refused = await manager.context().request.patch(`/api/accounts/${account!.id}/queue`, {
    headers: { origin: new URL(baseURL!).origin, "x-csrf-token": (await csrfTokensOf(MANAGER))[0]! },
    data: { paused: true },
  });
  expect(refused.status()).toBe(403);
  await manager.context().close();
});
