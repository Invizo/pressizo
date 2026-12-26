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

const FIRST_STEP = "Create the Studio's App";

/** Answers who owns the App and presses the button. `null` is the Owner's own GitHub account. */
async function createOwnedBy(page: Page, organization: string | null) {
  await page.waitForLoadState("networkidle");
  if (organization === null) await page.getByRole("radio", { name: "My own GitHub account" }).check();
  else await page.getByLabel("Organization name").fill(organization);
  await page.getByRole("button", { name: FIRST_STEP }).click();
}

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

for (const { owner, organization, creationPage } of [
  {
    owner: "an organization",
    organization: "https://github.com/example-org",
    creationPage: /\/organizations\/example-org\/settings\/apps\/new$/,
  },
  {
    owner: "the Owner's own account",
    organization: null,
    creationPage: /\/github-web\/settings\/apps\/new$/,
  },
]) {
  test(`the first step: ${owner} owns the App, and GitHub's page for choosing the account opens next`, async ({
    page,
  }) => {
    await page.goto("/integrations");
    await expect(page.getByRole("button", { name: FIRST_STEP })).toBeVisible();
    await expect(
      page.getByText(/connects to personal accounts and organizations, whoever owns it/),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Connect GitHub" })).toHaveCount(0);
    await expect(page.getByRole("radio", { name: "An organization" })).toBeChecked();

    const visited: string[] = [];
    page.on("request", (r) => {
      if (r.isNavigationRequest()) visited.push(new URL(r.url()).pathname);
    });
    await createOwnedBy(page, organization);
    await returnedApproved(page);
    const order = [
      creationPage,
      /\/api\/github\/app\/callback$/,
      /\/apps\/pressizo-[0-9a-f]{4}\/installations\/new$/,
      /\/api\/github\/callback$/,
      /\/login\/oauth\/authorize$/,
    ].map((step) => visited.findIndex((path) => step.test(path)));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // From now on Connect GitHub goes straight to that page: the App is not created again.
    const next = await page.request.get("/api/github/install", { maxRedirects: 0 });
    expect(new URL(next.headers()["location"]!).pathname).toMatch(
      /\/apps\/pressizo-[0-9a-f]{4}\/installations\/new$/,
    );
    await expect(page.getByText(/pressizo-[0-9a-f]{4}, created in the Studio/)).toBeVisible();
    // The e2e Studio runs on a local address: the webhook is off and the page says what to do instead.
    await expect(page.getByText(/webhook is off because the Studio runs on a local address/)).toBeVisible();
  });
}

test("a missing or wrong organization name is said at the field, and nothing goes to GitHub", async ({
  page,
}) => {
  const toGitHub: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.includes("/github-web/")) toGitHub.push(r.url());
  });
  await page.goto("/integrations");
  const name = page.getByLabel("Organization name");
  for (const typed of ["", "Example Org GmbH"]) {
    await createOwnedBy(page, typed);
    await expect(name).toHaveAccessibleDescription(/Enter the organization's name as it appears/);
    await expect(name).toBeFocused();
    await expect(name).toHaveValue(typed);
  }
  // The message goes away with the next letter, and with the other answer.
  await name.press("x");
  await expect(name).not.toHaveAccessibleDescription(/Enter the organization's name as it appears/);
  await page.getByRole("radio", { name: "My own GitHub account" }).check();
  await expect(name).toHaveCount(0);
  expect(toGitHub).toEqual([]);
  expect(await appRows()).toHaveLength(0);
});

test("the choice works by keyboard, and Enter in the name field continues to GitHub", async ({ page }) => {
  await page.goto("/integrations");
  await page.waitForLoadState("networkidle");
  const organization = page.getByRole("radio", { name: "An organization" });
  await organization.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: "My own GitHub account" })).toBeChecked();
  await page.keyboard.press("ArrowUp");
  await expect(organization).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Organization name")).toBeFocused();
  await page.keyboard.type("example-org");
  await page.keyboard.press("Enter");
  await returnedApproved(page);
});

test("coming back from GitHub without creating the App leaves the form ready", async ({ page }) => {
  // No content: the browser stays on the Studio's page, as it does when a kept page comes back.
  await page.route("**/github-web/organizations/**", (route) => route.fulfill({ status: 204 }));
  await page.goto("/integrations");
  await createOwnedBy(page, "example-org");
  await expect(page.getByRole("button", { name: "Opening GitHub" })).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await expect(page.getByRole("button", { name: FIRST_STEP })).toBeEnabled();
  await expect(page.getByLabel("Organization name")).toHaveValue("example-org");
});

test("a return with the wrong state stores nothing and says to start again", async ({ page }) => {
  await page.goto("/api/github/app/callback?code=abcdefghij123&state=forged");
  await page.waitForURL(/\/integrations\?github=create_state/);
  await expect(page.getByRole("alert").first()).toContainText("Nothing was saved");
  await expect(page.getByRole("button", { name: FIRST_STEP })).toBeVisible();
});

test("an expired code stores nothing and offers the first step again", async ({ page }) => {
  await page.goto("/integrations");
  // Press the button, let GitHub (the mock) issue the code, then age it past one hour before the Studio swaps it.
  await page.route("**/github-web/organizations/example-org/settings/apps/new**", async (route) => {
    const issued = await route.fetch({ maxRedirects: 0 });
    await mockControl(MOCK!).githubExpireManifestCodes();
    await route.fulfill({ response: issued });
  });
  await createOwnedBy(page, "example-org");
  await page.waitForURL(/\/integrations\?github=create_expired/);
  await expect(page.getByRole("alert").first()).toContainText("Nothing was saved");
  await expect(page.getByRole("button", { name: FIRST_STEP })).toBeVisible();
});

test("remove the stored setup brings the button back, and the page passes axe in both themes", async ({
  page,
}) => {
  for (const theme of THEMES) {
    await openInTheme(page, "/integrations", theme);
    expect(await seriousViolations(page), "before the App exists").toEqual([]);
    await createOwnedBy(page, "");
    await expect(page.getByLabel("Organization name")).toBeFocused();
    expect(await seriousViolations(page), "with the name missing").toEqual([]);
  }
  await page.goto("/integrations");
  await createOwnedBy(page, "example-org");
  await page.waitForURL(/\/integrations\?github=approved/);
  for (const theme of THEMES) {
    await openInTheme(page, "/integrations", theme);
    // The page chooses the only repository once it has read the list. Until then the button is disabled.
    await expect(page.getByRole("button", { name: "Connect this repository" })).toBeEnabled();
    expect(await seriousViolations(page), "after the App exists").toEqual([]);
  }
  await page.getByRole("button", { name: "Remove stored setup" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove stored setup" }).click();
  await expect(page.getByRole("button", { name: FIRST_STEP })).toBeVisible();
});
