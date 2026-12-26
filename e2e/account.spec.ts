import { expect, test, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";
import { OWNER, clearMail, readCode, readMail, resetSignInLimits } from "./signin-helpers";

/** Creating an account, being let in, signing in with a password, and looking after both in Settings. */
const NEW = "nia-account-e2e@example.com";
const WAITING = "wes-account-e2e@example.com";
const MEMBER = "mo-account-e2e@example.com";
const PASSWORD = "seven quiet green boats";
const OTHER = "nine loud yellow trains";
const PEOPLE = [NEW, WAITING, MEMBER];
const SIGNED_OUT = { storageState: { cookies: [], origins: [] } };

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from sessions where member_id in (select id from members where email = any(${PEOPLE}))`;
    await sql`delete from verifications where split_part(identifier, '-otp-', 2) = any(${PEOPLE})`;
    await sql`delete from notifications where kind = 'member.waiting'`;
    await sql`delete from members where email = any(${PEOPLE})`;
  });
  await resetSignInLimits();
  await Promise.all([...PEOPLE, OWNER].map(clearMail));
}
test.beforeEach(clean);
test.afterAll(clean);

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const person = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("someone registers, waits, is let in by the Owner with a role, and signs in with their password", async ({
  page,
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL, ...SIGNED_OUT });
  const theirs = await context.newPage();
  await theirs.goto("/sign-in");
  await theirs.getByRole("link", { name: "Create one" }).click();
  await expect(theirs.locator("h1")).toHaveText("Create your account");
  await theirs.getByLabel("Name").fill("Nia New");
  await theirs.getByLabel("Email address").fill(NEW);
  await theirs.getByLabel("Password", { exact: true }).fill("short");
  await theirs.getByRole("button", { name: "Create account" }).click();
  await expect(theirs.locator("p[role=alert]")).toContainText("at least 12 characters");
  await theirs.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await theirs.getByRole("button", { name: "Create account" }).click();

  await expect(theirs.getByLabel("6-digit code")).toBeFocused();
  await theirs.getByLabel("6-digit code").fill(await readCode(NEW, 15_000, "Confirm your address"));
  await theirs.getByRole("button", { name: "Confirm address" }).click();
  await expect(theirs.locator("h1")).toHaveText("Your address is confirmed");
  await expect(theirs.locator("h1")).toBeFocused();

  // Confirmed, but nobody let them in yet: the right password opens nothing.
  await signIn(theirs, NEW, PASSWORD);
  await expect(theirs.locator("p[role=alert]")).toContainText("waiting for approval");
  await theirs.goto("/posts");
  await expect(theirs).toHaveURL(/\/sign-in$/);

  expect(await readMail(OWNER, "waiting to join")).toContain("/team");
  await page.goto("/team");
  const row = person(page, "Nia New");
  await expect(row).toContainText(NEW);
  await row.getByRole("button", { name: "Let in Nia New" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Role" }).click();
  await page.getByRole("option", { name: "Writer" }).click();
  await dialog.getByRole("button", { name: "Let in", exact: true }).click();
  await expect(page.getByText("Nia New can sign in now.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Waiting for approval/ })).toHaveCount(0);
  await expect(person(page, "Nia New")).toContainText("Writer");
  await readMail(NEW, "You can now use");

  await signIn(theirs, NEW, PASSWORD);
  await theirs.waitForURL((url) => url.pathname === "/");
  await expect(theirs.getByRole("link", { name: "Team" })).toHaveCount(0);

  // A new role holds from their next page on, without signing in again.
  await person(page, "Nia New").getByRole("button", { name: "Change role and apps of Nia New" }).click();
  await dialog.getByRole("combobox", { name: "Role" }).click();
  await page.getByRole("option", { name: "Admin" }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("The access of Nia New was changed.", { exact: true })).toBeVisible();
  await theirs.goto("/team");
  await expect(theirs.getByRole("button", { name: "Invite someone" })).toBeVisible();
  await context.close();
});

test("the Owner declines someone, who then cannot sign in", async ({ page, browser, baseURL }) => {
  await withDb(
    (sql) =>
      sql`insert into members (email, name, status, email_verified) values (${WAITING}, 'Wes Waiting', 'pending', true)`,
  );
  await page.goto("/team");
  await person(page, "Wes Waiting").getByRole("button", { name: "Decline Wes Waiting" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Decline", exact: true }).click();
  await expect(page.getByText("Wes Waiting was declined.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Wes Waiting" })).toHaveCount(0);
  const context = await browser.newContext({ baseURL, ...SIGNED_OUT });
  const theirs = await context.newPage();
  await signIn(theirs, WAITING, PASSWORD);
  await expect(theirs.locator("p[role=alert]")).toContainText("That email address or password is not right.");
  await context.close();
});

test("a member sets a password by code, changes it and their picture in Settings, and signs out", async ({
  browser,
  baseURL,
}) => {
  await withDb(
    (sql) => sql`insert into members (email, name, role_id, email_verified)
                 select ${MEMBER}, 'Mo Member', id, true from roles where built_in_key = 'writer'`,
  );
  const context = await browser.newContext({ baseURL, ...SIGNED_OUT });
  const page = await context.newPage();
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await page.getByLabel("Email address").fill(MEMBER);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.getByLabel("6-digit code").fill(await readCode(MEMBER, 15_000, "set a new"));
  await page.getByLabel("New password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.locator("h1")).toHaveText("Your password is set");
  await expect(page.locator("h1")).toBeFocused();
  await signIn(page, MEMBER, PASSWORD);
  await page.waitForURL((url) => url.pathname === "/");

  await page.getByRole("button", { name: `Account: ${MEMBER}` }).click();
  await expect(page.getByRole("menu")).toContainText("Mo Member");
  expect(await seriousViolations(page), "account menu").toEqual([]);
  await page.getByRole("menuitem", { name: "Profile and settings" }).click();
  await page.waitForURL((url) => url.pathname === "/settings");

  const access = page.locator("section[aria-labelledby=access]");
  await expect(access).toContainText("Writer");
  await expect(access).toContainText("All apps");

  await page.getByLabel("Picture").setInputFiles({
    name: "note.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("not a picture"),
  });
  await expect(page.locator("#picture-error")).toBeVisible();
  await page.getByLabel("Picture").setInputFiles({
    name: "me.png",
    mimeType: "image/png",
    buffer: await page.screenshot(),
  });
  await expect(page.getByText("Picture saved.", { exact: true })).toBeVisible();
  const picture = page.locator("section[aria-labelledby=profile] img");
  await expect(picture).toBeVisible();
  expect(await picture.evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBe(
    256,
  );
  await page.getByRole("button", { name: "Remove picture" }).click();
  await expect(page.getByText("Picture removed.", { exact: true })).toBeVisible();
  await expect(picture).toHaveCount(0);

  await page.getByLabel("Present password").fill(OTHER);
  await page.getByLabel("New password", { exact: true }).fill(OTHER);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.locator("section[aria-labelledby=password-heading] [role=alert]")).toBeVisible();
  await page.getByLabel("Present password").fill(PASSWORD);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByText("Password saved.", { exact: false }).first()).toBeVisible();

  await page.getByRole("button", { name: `Account: ${MEMBER}` }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL((url) => url.pathname === "/sign-in");
  await signIn(page, MEMBER, PASSWORD);
  await expect(page.locator("p[role=alert]")).toContainText("not right");
  await signIn(page, MEMBER, OTHER);
  await page.waitForURL((url) => url.pathname === "/");
  await context.close();
});

for (const theme of THEMES) {
  test(`the account pages have no serious accessibility problems and no sideways scroll (${theme})`, async ({
    page,
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      ...SIGNED_OUT,
      viewport: { width: 360, height: 780 },
    });
    const out = await context.newPage();
    for (const path of ["/register", "/forgot-password"]) {
      await openInTheme(out, path, theme);
      expect(await seriousViolations(out), path).toEqual([]);
      expect(await noSidewaysScroll(out), path).toBe(true);
    }
    await context.close();

    await withDb(
      (sql) =>
        sql`insert into members (email, name, status, email_verified) values (${WAITING}, 'Wes Waiting', 'pending', true)`,
    );
    await openInTheme(page, "/team", theme);
    await expect(page.getByRole("heading", { name: /Waiting for approval/ })).toBeVisible();
    expect(await seriousViolations(page), "team").toEqual([]);
    expect(await noSidewaysScroll(page), "team").toBe(true);
    await page.getByRole("button", { name: "Let in Wes Waiting" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await seriousViolations(page), "let in").toEqual([]);
  });
}
