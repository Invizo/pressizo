import { expect, test, type Page } from "@playwright/test";
import { mockControl } from "../tools/mock-servers/src/client";
import { withDb } from "./db";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { resetSignInLimits, signInThroughUi } from "./signin-helpers";

// The "connect" tests need a web app wired to the mock networks and that mock's control address.
const MOCK = process.env.E2E_ACCOUNTS_MOCK_URL;
const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";
void MAILPIT;

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from social_account_apps`;
    await sql`delete from pending_connections`;
    await sql`delete from oauth_states`;
    await sql`delete from social_accounts`;
    await sql`delete from apps where slug like 'e2e-%'`;
  });
}

async function connectX(page: Page, app: string) {
  await page.goto("/accounts");
  await page.getByRole("button", { name: "Connect X", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Continue to X" }).click();
  await page.waitForURL(/\/accounts\?pending=/);
  await page
    .getByTestId("pending-panel")
    .getByRole("checkbox", { name: postsFor(app) })
    .check();
  await page.getByRole("button", { name: "Connect 1 account" }).click();
  await expect(page.getByTestId("account-row")).toHaveCount(1);
}

/** The tick of one app in an account's row. */
const postsFor = (app: string) => new RegExp(` on X posts for ${app}$`);
const linksInDb = () =>
  withDb(async (sql) =>
    (await sql`select app_slug from social_account_apps order by app_slug`).map((r) => r.app_slug),
  );

test.beforeEach(async () => {
  await clean();
  await withDb(
    (sql) => sql`
      insert into apps (slug, name, blog_enabled, social_enabled, in_site)
      values ('e2e-gridora', 'Gridora', false, true, true), ('e2e-stackly', 'Stackly', false, true, true)`,
  );
});
test.afterAll(clean);

// The "Set up needed" row is checked by a render test (accounts-manager.test.tsx) and by network-setup.spec.ts: the Docker run sets every network up from the environment.

test("an Owner sees what works at this address, on a phone and on a wide screen", async ({ page }) => {
  await page.goto("/accounts");
  const overview = page.getByRole("region", { name: "What works at this address" });
  await expect(overview).toContainText(new URL(page.url()).origin);
  await expect(overview.getByTestId("reach-linkedin").getByTestId("reach-files")).toContainText("Yes");
  await expect(overview.getByTestId("reach-instagram").getByTestId("reach-files")).toContainText("No");
  await expect(overview.getByTestId("reach-instagram")).toContainText("public https address");
  for (const width of [360, 820, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of THEMES) {
      await openInTheme(page, "/accounts", theme);
      await expect(overview).toBeVisible();
      const wider = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(wider, `${width} px`).toBeLessThanOrEqual(0);
      expect(await seriousViolations(page), `${width} px, ${theme}`).toEqual([]);
      await overview.screenshot({ path: `test-results/address-${width}-${theme}.png` });
    }
  }
});

test("a member who cannot set up connections does not get that overview", async ({ browser, baseURL }) => {
  const manager = "address-manager@example.com";
  await resetSignInLimits();
  await withDb(
    (sql) =>
      sql`insert into members (email, name, role_id) select ${manager}, 'Mia Manager', id from roles where built_in_key = 'social_manager'`,
  );
  const context = await browser.newContext({ baseURL: baseURL!, storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    await signInThroughUi(page, manager);
    const answer = await page.goto("/accounts");
    await expect(page.getByTestId("accounts-lead")).toBeVisible();
    expect(await answer!.text()).not.toContain("What works at this address");
  } finally {
    await context.close();
    await withDb((sql) => sql`delete from members where email = ${manager}`);
  }
});

test.describe("with the mock networks", () => {
  test.skip(!MOCK, "set E2E_ACCOUNTS_MOCK_URL to the mock servers the web app talks to");
  test.beforeEach(async () => {
    await mockControl(MOCK!).reset();
  });

  test("OAuth: permissions are listed first, the pick-and-link panel appears, then the account is listed", async ({
    page,
  }) => {
    await page.goto("/accounts");
    await expect(page.getByTestId("network-x").getByText("Set up needed")).toHaveCount(0);
    await page.getByRole("button", { name: "Connect X", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("The Studio will ask X for permission to:");
    await expect(dialog.getByRole("listitem").first()).toBeVisible();
    await dialog.getByRole("button", { name: "Continue to X" }).click();
    await page.waitForURL(/\/accounts\?pending=/);
    const panel = page.getByTestId("pending-panel");
    await expect(panel.getByRole("heading", { name: "X found 1 account" })).toBeFocused();
    for (const theme of THEMES) {
      await openInTheme(page, page.url(), theme);
      expect(await seriousViolations(page)).toEqual([]);
    }
    // Without an app nothing is saved, and the message says what is missing.
    await panel.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(panel.getByRole("alert")).toContainText("an app or the whole company");
    await panel.getByRole("checkbox", { name: postsFor("Gridora") }).check();
    await panel.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(page.getByTestId("account-row")).toHaveCount(1);
    await expect(page.getByTestId("account-status")).toHaveText("Connected");
    await expect(page.getByRole("checkbox", { name: postsFor("Gridora") })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: postsFor("Stackly") })).not.toBeChecked();
    await expect(page.getByTestId("accounts-lead")).toHaveText("1 account on 1 network. It can post.");
    await expect(page.locator("body")).not.toContainText("x-client-secret");
    for (const theme of THEMES) {
      await openInTheme(page, "/accounts", theme);
      expect(await seriousViolations(page)).toEqual([]);
    }
  });

  test("Cancel at the network shows a cancelled message and saves nothing", async ({ page }) => {
    await page.goto("/accounts?connect=cancelled");
    await expect(page.getByTestId("connect-banner")).toContainText("Connection cancelled");
    await expect(page.getByTestId("account-row")).toHaveCount(0);
    await page.goto("/accounts?connect=invalid");
    await expect(page.getByTestId("connect-banner")).toContainText("did not match");
  });

  test("a tick is saved at once, Undo puts it back, and it is still there after a reload", async ({
    page,
  }) => {
    await connectX(page, "Stackly");
    await page.getByRole("checkbox", { name: postsFor("Gridora") }).check();
    await expect(page.getByText(/on X now posts for Gridora\.$/)).toBeVisible();
    await expect.poll(linksInDb).toEqual(["e2e-gridora", "e2e-stackly"]);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText(/on X no longer posts for Gridora\.$/)).toBeVisible();
    await expect(page.getByRole("checkbox", { name: postsFor("Gridora") })).not.toBeChecked();
    await expect.poll(linksInDb).toEqual(["e2e-stackly"]);

    // The last app stays: an account without one could not post for anybody.
    await page.getByRole("checkbox", { name: postsFor("Stackly") }).click();
    await expect(page.getByTestId("account-row").getByRole("alert")).toContainText("needs at least one app");
    await expect(page.getByRole("checkbox", { name: postsFor("Stackly") })).toBeChecked();

    await page.getByRole("checkbox", { name: / on X posts for the whole company$/ }).check();
    await expect(page.getByText(/on X now posts for the whole company\.$/)).toBeVisible();
    await page.reload();
    await expect(page.getByRole("checkbox", { name: / on X posts for the whole company$/ })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: postsFor("Stackly") })).toBeChecked();
  });

  test("More opens Compose with the account chosen, and disconnects after a confirmation", async ({
    page,
  }) => {
    await connectX(page, "Stackly");
    const more = page.getByRole("button", { name: /^More for .+ on X$/ });
    await more.click();
    await page.getByRole("menuitem", { name: "Write a post" }).click();
    await page.waitForURL(/\/compose\?account=/);
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
    await page.goto("/accounts");

    await more.click();
    await page.getByRole("menuitem", { name: "Disconnect" }).click();
    const confirm = page.getByRole("dialog");
    await expect(confirm).toContainText("moves every queued post");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toHaveCount(0);
    await expect(page.getByTestId("account-row")).toHaveCount(1);
    await more.click();
    await page.getByRole("menuitem", { name: "Disconnect" }).click();
    await confirm.getByRole("button", { name: "Disconnect account" }).click();
    await expect(page.getByTestId("account-row")).toHaveCount(0);
    await expect(page.getByTestId("accounts-lead")).toContainText("No accounts are connected yet");
  });

  test("Connect another and Sign in again both go through X, and Start over drops what was found", async ({
    page,
  }) => {
    await connectX(page, "Stackly");
    const toX = page.getByRole("dialog").getByRole("button", { name: "Continue to X" });
    const panel = page.getByTestId("pending-panel");

    await page.getByRole("button", { name: "Connect another X account" }).click();
    await toX.click();
    await page.waitForURL(/\/accounts\?pending=/);
    await expect(panel).toContainText("Already connected");
    await panel.getByRole("button", { name: "Start over" }).click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId("account-row")).toHaveCount(1);
    expect(await withDb((sql) => sql`select 1 from pending_connections`)).toHaveLength(0);

    await page.getByRole("button", { name: /^More for .+ on X$/ }).click();
    await page.getByRole("menuitem", { name: "Sign in again" }).click();
    await toX.click();
    await page.waitForURL(/\/accounts\?pending=/);
    await expect(panel.getByRole("checkbox", { name: postsFor("Stackly") })).toBeChecked();
  });

  test("a revoked account shows Reconnect needed with the reason", async ({ page }) => {
    await connectX(page, "Gridora");
    await withDb((sql) => sql`update social_accounts set status = 'reconnect_needed', queue_paused = true`);
    await page.reload();
    await expect(page.getByTestId("account-status")).toHaveText("Reconnect needed");
    await expect(page.getByText("no longer accepts the saved access")).toBeVisible();
    await page.getByRole("link", { name: /on X needs a new sign-in$/ }).click();
    await expect(page.getByRole("button", { name: /^Reconnect / })).toBeInViewport();
    expect(await seriousViolations(page)).toEqual([]);
    await page.getByRole("button", { name: /^Reconnect / }).click();
    await page.waitForURL(/\/accounts\?pending=/);
    await expect(page.getByTestId("pending-panel")).toContainText("Already connected");
    await expect(
      page.getByTestId("pending-panel").getByRole("checkbox", { name: postsFor("Gridora") }),
    ).toBeChecked();
    await page.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(page.getByTestId("account-status")).toHaveText("Connected");
  });
});
