import { expect, test, type Page } from "@playwright/test";
import { withDb } from "./db";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { clearMail, readMail, resetSignInLimits, signInThroughUi } from "./signin-helpers";

const ADMIN = "admin-people-e2e@example.com";
const WRITER = "writer-people-e2e@example.com";
const EDITOR = "editor-people-e2e@example.com";
const INVITED = "invited-people-e2e@example.com";
const PEOPLE = [ADMIN, WRITER, EDITOR];

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from sessions where member_id in (select id from members where email = any(${PEOPLE}))`;
    await sql`delete from verifications where split_part(identifier, '-otp-', 2) = any(${[...PEOPLE, INVITED]})`;
    await sql`delete from invites where email = ${INVITED}`;
    await sql`delete from members where email = any(${PEOPLE})`;
  });
}

async function seed() {
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name) values ('gridora', 'Gridora') on conflict do nothing`;
    await sql`insert into members (email, name, role_id) select ${ADMIN}, 'Ada Admin', id from roles where built_in_key = 'admin'`;
    await sql`insert into members (email, name, role_id) select ${WRITER}, 'Wren Writer', id from roles where built_in_key = 'writer'`;
    await sql`insert into members (email, name, role_id) select ${EDITOR}, 'Eli Editor', id from roles where built_in_key = 'editor'`;
  });
  await resetSignInLimits();
}

test.beforeEach(seed);
test.afterAll(async () => {
  await clean();
  await withDb(
    (sql) =>
      sql`delete from apps where slug = 'gridora' and not exists (select 1 from posts where app_slug = 'gridora')`,
  );
});

async function signedInAs(
  browser: import("@playwright/test").Browser,
  baseURL: string | undefined,
  email: string,
) {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await signInThroughUi(page, email);
  return { context, page };
}

const person = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });

test("an Admin invites a Writer for one app, resends, revokes, and suspends and restores an Editor", async ({
  browser,
  baseURL,
}) => {
  const { context, page } = await signedInAs(browser, baseURL, ADMIN);
  await page.goto("/team");
  await expect(page.locator("h1")).toHaveText("Team");

  // The Owner row has no actions for an Admin; the Owner role is not on offer in the invite form.
  const owner = page.getByRole("listitem").filter({ hasText: "owner@example.com" }).first();
  await expect(owner.getByRole("button")).toHaveCount(0);

  await clearMail(INVITED);
  await page.getByRole("button", { name: "Invite someone" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Email address").fill(INVITED);
  await dialog.getByRole("combobox", { name: "Role" }).click();
  await expect(page.getByRole("option", { name: "Owner" })).toHaveCount(0);
  await page.getByRole("option", { name: "Writer" }).click();
  await dialog.getByLabel("Gridora").check();
  await dialog.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText(`Invite sent to ${INVITED}.`, { exact: true })).toBeVisible();

  const pending = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: INVITED }) });
  await expect(pending).toContainText("Writer");
  await expect(pending).toContainText("Invite pending");
  await expect(pending).toContainText("gridora");
  expect(await readMail(INVITED, "invited")).toContain("/invite/");

  // Resend sends a new email with a new link.
  const firstLink = (await readMail(INVITED, "invited")).match(/\/invite\/(\S+)/)![1];
  await clearMail(INVITED);
  await pending.getByRole("button", { name: `Resend invite to ${INVITED}` }).click();
  await expect(
    page.getByRole("list", { name: "Notifications" }).getByText(/A new invite was sent to/),
  ).toBeVisible();
  const secondLink = (await readMail(INVITED, "invited")).match(/\/invite\/(\S+)/)![1];
  expect(secondLink).not.toBe(firstLink);

  // Revoke asks first, then the invite is gone and the old link says it is no longer valid.
  await pending.getByRole("button", { name: `Revoke invite for ${INVITED}` }).click();
  await dialog.getByRole("button", { name: "Revoke invite" }).click();
  await expect(page.getByText(`The invite for ${INVITED} was revoked.`, { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: INVITED })).toHaveCount(0);
  await page.goto(`/invite/${secondLink}`);
  await expect(page.getByRole("heading", { name: "This invite can't be used" })).toBeVisible();

  // Suspend and restore an Editor.
  await page.goto("/team");
  const editor = person(page, "Eli Editor");
  await editor.getByRole("button", { name: "Suspend Eli Editor" }).click();
  await dialog.getByRole("button", { name: "Suspend", exact: true }).click();
  await expect(page.getByText("Eli Editor is suspended.", { exact: true })).toBeVisible();
  await expect(editor).toContainText("Suspended");
  await editor.getByRole("button", { name: "Restore Eli Editor" }).click();
  await dialog.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByText("Eli Editor is active again.", { exact: true })).toBeVisible();
  await expect(editor).toContainText("Active");
  await context.close();
});

test("a suspended Editor's open browser is signed out at once", async ({ browser, baseURL }) => {
  const editorSide = await signedInAs(browser, baseURL, EDITOR);
  await editorSide.page.goto("/posts");
  await expect(editorSide.page.locator("h1:visible")).toBeVisible();
  const adminSide = await signedInAs(browser, baseURL, ADMIN);
  await adminSide.page.goto("/team");
  await person(adminSide.page, "Eli Editor").getByRole("button", { name: "Suspend Eli Editor" }).click();
  await adminSide.page.getByRole("dialog").getByRole("button", { name: "Suspend", exact: true }).click();
  await expect(adminSide.page.getByText("Eli Editor is suspended.", { exact: true })).toBeVisible();
  await editorSide.page.goto("/posts");
  await editorSide.page.waitForURL((url) => url.pathname === "/sign-in");
  await editorSide.context.close();
  await adminSide.context.close();
});

test("a Writer who opens the Team address sees no access and no member data", async ({
  browser,
  baseURL,
}) => {
  const { context, page } = await signedInAs(browser, baseURL, WRITER);
  await expect(page.locator("h1")).toBeVisible();
  await expect(page.locator("#studio-nav").getByRole("link", { name: "Team" })).toHaveCount(0);
  await page.goto("/team");
  await expect(page.getByRole("heading", { name: "You don't have access to this page" })).toBeVisible();
  await expect(page.locator("h1")).toHaveText("Team");
  const text = await page.locator("body").innerText();
  for (const secret of ["owner@example.com", ADMIN, EDITOR, "Eli Editor", "Invite someone"]) {
    expect(text).not.toContain(secret);
  }
  // The server refuses the actions too, not just the page.
  const res = await page.request.post("/api/team/invites", {
    data: {},
    headers: { origin: new URL(page.url()).origin },
  });
  expect([401, 403]).toContain(res.status());
  await context.close();
});

for (const theme of THEMES) {
  test(`People has no serious accessibility violations in ${theme}`, async ({ page }) => {
    await openInTheme(page, "/team", theme);
    expect(await seriousViolations(page)).toEqual([]);
  });
}

test("People has no horizontal overflow and its dialog works from the keyboard", async ({ page }) => {
  await page.goto("/team");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Invite someone" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
