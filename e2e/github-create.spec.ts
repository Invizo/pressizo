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
const question = (page: Page) => page.getByRole("dialog", { name: "Where is your repository?" });
const mine = (page: Page) => question(page).getByRole("button", { name: /^My GitHub account/ });
const theirs = (page: Page) => question(page).getByRole("button", { name: /^An organization/ });
const orgName = (page: Page) => question(page).getByLabel("Organization name");
const onward = (page: Page) => question(page).getByRole("button", { name: "Continue to GitHub" });

async function ask(page: Page) {
  await page.waitForLoadState("networkidle");
  await opener(page).click();
  await expect(question(page)).toBeVisible();
}

/** Answers where the repository is and goes on to GitHub. `null` is the Owner's own GitHub account. */
async function connectOn(page: Page, organization: string | null) {
  await ask(page);
  if (organization === null) return mine(page).click();
  await theirs(page).click();
  await orgName(page).fill(organization);
  await onward(page).click();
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
  test(`the repository is on ${owner}: the App is created there, and GitHub's page for choosing repositories opens next`, async ({
    page,
  }) => {
    await page.goto("/integrations");
    await expect(opener(page)).toHaveCount(1);
    await expect(page.getByRole("link", { name: CONNECT })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Organization name" })).toHaveCount(0);

    const visited: string[] = [];
    page.on("request", (r) => {
      if (r.isNavigationRequest()) visited.push(new URL(r.url()).pathname);
    });
    await connectOn(page, organization);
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
    // From now on the button goes straight to that page: the App is not created again.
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
  await ask(page);
  await theirs(page).click();
  const name = orgName(page);
  for (const typed of ["", "Example Org GmbH"]) {
    await name.fill(typed);
    await onward(page).click();
    await expect(name).toHaveAccessibleDescription(/Enter the organization's name as it appears/);
    await expect(name).toBeFocused();
    await expect(name).toHaveValue(typed);
  }
  // The message goes away with the next letter.
  await name.press("x");
  await expect(name).not.toHaveAccessibleDescription(/Enter the organization's name as it appears/);
  expect(toGitHub).toEqual([]);
  expect(await appRows()).toHaveLength(0);
});

test("the window works by keyboard: Escape sends nothing, and Enter in the name field goes on to GitHub", async ({
  page,
}) => {
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/github/app/create")) sent.push(r.url());
  });
  await page.goto("/integrations");
  await page.waitForLoadState("networkidle");
  await opener(page).focus();
  await page.keyboard.press("Enter");
  await expect(question(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question(page)).toHaveCount(0);
  await expect(opener(page)).toBeFocused();
  expect(sent).toEqual([]);

  await page.keyboard.press("Enter");
  await expect(question(page)).toBeVisible();
  for (let i = 0; i < 6; i++) {
    if (await theirs(page).evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(theirs(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(orgName(page)).toBeFocused();
  await page.keyboard.type("example-org");
  await page.keyboard.press("Enter");
  await returnedApproved(page);
});

test("coming back from GitHub without creating the App leaves the window ready", async ({ page }) => {
  // No content: the browser stays on the Studio's page, as it does when a kept page comes back.
  await page.route("**/github-web/organizations/**", (route) => route.fulfill({ status: 204 }));
  await page.goto("/integrations");
  await connectOn(page, "example-org");
  await expect(page.getByRole("button", { name: "Opening GitHub" })).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await expect(onward(page)).toBeEnabled();
  await expect(orgName(page)).toHaveValue("example-org");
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
  await page.route("**/github-web/organizations/example-org/settings/apps/new**", async (route) => {
    const issued = await route.fetch({ maxRedirects: 0 });
    await mockControl(MOCK!).githubExpireManifestCodes();
    await route.fulfill({ response: issued });
  });
  await connectOn(page, "example-org");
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
    await ask(page);
    expect(await seriousViolations(page), "with the window open").toEqual([]);
    await page.screenshot({ path: shot(page, `window-${theme}`) });
    await theirs(page).click();
    await onward(page).click();
    await expect(orgName(page)).toBeFocused();
    await expect(orgName(page)).toHaveAccessibleDescription(/Enter the organization's name/);
    expect(await seriousViolations(page), "with the name missing").toEqual([]);
    const cut = await question(page).evaluate((el) =>
      [el, ...el.querySelectorAll("*")].some((n) => n.getBoundingClientRect().right > window.innerWidth + 1),
    );
    expect(cut, "something reaches past the screen").toBe(false);
    await page.screenshot({ path: shot(page, `organization-${theme}`) });
  }
  await page.goto("/integrations");
  await connectOn(page, "example-org");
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
