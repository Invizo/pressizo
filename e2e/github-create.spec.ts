import { expect, test, type Page } from "@playwright/test";
import { mockControl } from "../tools/mock-servers/src/client";
import { settleCredentialCache, withDb } from "./db";
import { returnedApproved } from "./github";
import { THEMES, openInTheme, seriousViolations } from "./axe";

// Needs a web app wired to the mock GitHub (GITHUB_API_URL, GITHUB_WEB_URL) with NO GITHUB_APP_* values in its
// environment, so the App can be created from the page. Set E2E_GITHUB_CREATE=1 for that run.
const MOCK = process.env.E2E_SETUP_MOCK_URL ?? process.env.E2E_GITHUB_MOCK_URL;
test.skip(
  !MOCK || process.env.E2E_GITHUB_CREATE !== "1",
  "set E2E_GITHUB_MOCK_URL and E2E_GITHUB_CREATE=1 against a web app without GITHUB_APP_* values",
);

const CONNECT = "Connect with GitHub";
const opener = (page: Page) => page.getByRole("button", { name: CONNECT });

async function connect(page: Page) {
  await page.waitForLoadState("networkidle");
  await opener(page).click();
}

const shot = (page: Page, name: string) =>
  `test-results/github-connect-${name}-${page.viewportSize()!.width}.png`;

const appRows = () =>
  withDb(async (sql) => sql`select 1 from connection_credentials where "group" = 'github_app'`);

const clean = () =>
  withDb(async (sql) => {
    await sql`delete from repo_connection`;
    await sql`delete from github_installations`;
    await sql`delete from connection_credentials where "group" = 'github_app'`;
    await sql`delete from settings where key = 'posts.storage'`;
  });

test.beforeEach(async () => {
  await mockControl(MOCK!).reset();
  await clean();
  // GitHub's part of the page is shown once GitHub is chosen; choosing it is checked in post-storage.spec.ts.
  await withDb((sql) => sql`insert into settings (key, value) values ('posts.storage', '"github"'::jsonb)`);
  await settleCredentialCache();
});
test.afterAll(clean);

test("one press goes to GitHub: the App is created there, and GitHub's page for accounts and repositories opens next", async ({
  page,
}) => {
  await page.goto("/integrations");
  await expect(opener(page)).toHaveCount(1);
  await expect(page.getByRole("link", { name: CONNECT })).toHaveCount(0);
  await expect(opener(page)).toHaveAccessibleDescription(/choose your account or an organization/);

  const visited: string[] = [];
  page.on("request", (r) => {
    if (r.isNavigationRequest()) visited.push(new URL(r.url()).pathname);
  });
  await page.waitForLoadState("networkidle");
  await opener(page).focus();
  await page.keyboard.press("Enter");
  await returnedApproved(page);
  const order = [
    /\/github-web\/settings\/apps\/new$/,
    /\/api\/github\/app\/callback$/,
    /\/apps\/pressizo-[0-9a-f]{4}\/installations\/new$/,
    /\/api\/github\/callback$/,
    /\/login\/oauth\/authorize$/,
  ].map((step) => visited.findIndex((path) => step.test(path)));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  // From now on the button goes straight to that page: the App is not created again.
  const next = await page.request.get("/api/github/install", { maxRedirects: 0 });
  expect(new URL(next.headers()["location"]!).pathname).toMatch(
    /\/apps\/pressizo-[0-9a-f]{4}\/installations\/new$/,
  );
  await expect(page.getByText(/pressizo-[0-9a-f]{4}, created in the Studio/)).toBeVisible();
  // The e2e Studio runs on a local address: the webhook is off and the page says what to do instead.
  await expect(page.getByText(/webhook is off because the Studio runs on a local address/)).toBeVisible();
});

test("coming back from GitHub without creating the App leaves the button ready", async ({ page }) => {
  // No content: the browser stays on the Studio's page, as it does when a kept page comes back.
  await page.route("**/github-web/settings/apps/new**", (route) => route.fulfill({ status: 204 }));
  await page.goto("/integrations");
  await connect(page);
  await expect(page.getByRole("button", { name: "Opening GitHub" })).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await expect(opener(page)).toBeEnabled();
  expect(await appRows()).toHaveLength(0);
});

test("a return with the wrong state stores nothing and says to start again", async ({ page }) => {
  await page.goto("/api/github/app/callback?code=abcdefghij123&state=forged");
  await page.waitForURL(/\/integrations\?github=create_state/);
  await expect(page.getByRole("alert").first()).toContainText("Nothing was saved");
  await expect(opener(page)).toBeVisible();
});

test("an expired code stores nothing and offers the button again", async ({ page }) => {
  await page.goto("/integrations");
  // Press the button, let GitHub (the mock) issue the code, then age it past one hour before the Studio swaps it.
  await page.route("**/github-web/settings/apps/new**", async (route) => {
    const issued = await route.fetch({ maxRedirects: 0 });
    await mockControl(MOCK!).githubExpireManifestCodes();
    await route.fulfill({ response: issued });
  });
  await connect(page);
  await page.waitForURL(/\/integrations\?github=create_expired/);
  await expect(page.getByRole("alert").first()).toContainText("Nothing was saved");
  await expect(opener(page)).toBeVisible();
});

test("remove the stored setup brings the button back, and the page passes axe in both themes", async ({
  page,
}) => {
  for (const theme of THEMES) {
    await openInTheme(page, "/integrations", theme);
    expect(await seriousViolations(page), "before the App exists").toEqual([]);
    await page.screenshot({ path: shot(page, `button-${theme}`), fullPage: true });
    const cut = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(cut, "something reaches past the screen").toBe(false);
  }
  await page.goto("/integrations");
  await connect(page);
  await page.waitForURL(/\/integrations\?github=approved/);
  for (const theme of THEMES) {
    await openInTheme(page, "/integrations", theme);
    // The page chooses the only repository once it has read the list. Until then the button is disabled.
    await expect(page.getByRole("button", { name: "Connect this repository" })).toBeEnabled();
    expect(await seriousViolations(page), "after the App exists").toEqual([]);
  }
  await page.getByRole("button", { name: "Remove stored setup" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove stored setup" }).click();
  await expect(opener(page)).toBeVisible();
});
