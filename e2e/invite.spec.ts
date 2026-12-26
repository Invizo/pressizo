import { expect, test } from "@playwright/test";
import { csrfTokensOf, withDb } from "./db";
import { clearMail, readCode, readMail, OWNER } from "./signin-helpers";
import { seriousViolations } from "./axe";

const INVITEE = "invitee-e2e@example.com";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from sessions where member_id in (select id from members where email = ${INVITEE})`;
    await sql`delete from verifications where split_part(identifier, '-otp-', 2) = ${INVITEE}`;
    await sql`delete from sign_in_attempts where email = ${INVITEE}`;
    await sql`delete from invites where email = ${INVITEE}`;
    await sql`delete from members where email = ${INVITEE}`;
  });
}

test.beforeEach(clean);
test.afterAll(clean);

async function inviteAsOwner(page: import("@playwright/test").Page, role = "writer") {
  await clearMail(INVITEE);
  const roleId = (await withDb((sql) => sql`select id from roles where built_in_key = ${role}`))[0]!.id;
  // The page's own session is one of the owner's live sessions; the right token is the one the server accepts.
  const origin = new URL(page.url()).origin;
  let status = 0;
  for (const token of await csrfTokensOf(OWNER)) {
    const res = await page.request.post("/api/team/invites", {
      data: { email: INVITEE, roleId, appScope: ["gridora"] },
      headers: { "x-csrf-token": token, origin },
    });
    status = res.status();
    if (status !== 403) break;
  }
  expect(status).toBe(201);
  const text = await readMail(INVITEE, "invited");
  return text.match(/https?:\/\/\S+\/invite\/[A-Za-z0-9_-]+/)![0];
}

test("an invitee opens the emailed link, enters the code sent to their address and lands on Home", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/");
  const link = await inviteAsOwner(page);
  // A new browser: nobody is signed in there.
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const invitee = await context.newPage();
  await invitee.goto(new URL(link).pathname);
  await expect(invitee.locator("h1")).toHaveText("Join Pressizo");
  await expect(invitee.getByText("You are invited as Writer for gridora.")).toBeVisible();
  expect(await seriousViolations(invitee)).toEqual([]);

  await invitee.getByRole("button", { name: "Email me a code" }).click();
  await expect(invitee.getByTestId("invite-code-intro")).toContainText(INVITEE);
  const code = await readCode(INVITEE);
  await invitee.getByLabel("6-digit code").fill(code);
  await invitee.getByRole("button", { name: "Join the team" }).click();
  await invitee.waitForURL((url) => url.pathname === "/");
  await expect(invitee.locator("h1")).toBeVisible();

  const [member] = await withDb(
    (sql) =>
      sql`select m.status, m.app_scope, r.name as role from members m join roles r on r.id = m.role_id where m.email = ${INVITEE}`,
  );
  expect(member).toMatchObject({ status: "active", role: "Writer", app_scope: ["gridora"] });

  // The link works once: a second visit says it is no longer valid and creates nothing.
  await invitee.goto(new URL(link).pathname);
  await expect(invitee.getByRole("heading", { name: "This invite can't be used" })).toBeVisible();
  await expect(invitee.getByRole("status")).toContainText("no longer valid");
  await context.close();
});

test("an expired link says so and gives no way to join", async ({ page, browser, baseURL }) => {
  await page.goto("/");
  const link = await inviteAsOwner(page, "viewer");
  await withDb(
    (sql) => sql`update invites set expires_at = now() - interval '1 minute' where email = ${INVITEE}`,
  );
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const invitee = await context.newPage();
  await invitee.goto(new URL(link).pathname);
  await expect(invitee.getByRole("heading", { name: "This invite has expired" })).toBeVisible();
  await expect(invitee.getByText("Ask the person who invited you for a new one.")).toBeVisible();
  await expect(invitee.getByRole("button", { name: "Email me a code" })).toHaveCount(0);
  expect(await withDb((sql) => sql`select 1 from members where email = ${INVITEE}`)).toHaveLength(0);
  await context.close();
});
