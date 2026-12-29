import { expect, test, type Browser, type Page } from "@playwright/test";
import { withDb } from "./db";
import { blocks, cleanDocs, docMenu, line, newDoc, openDoc, saved, text, title, toLineEnd } from "./docs";
import { resetSignInLimits, signInThroughUi } from "./signin-helpers";

// Task 2.9, 2.10, 2.11 and 2.15: two members in one doc, comments, versions, and a connection that goes away.

const GIL = "gil.docs@example.com";
let gil: Page;

async function clean() {
  await cleanDocs();
  await withDb((sql) => sql`delete from members where email = ${GIL}`);
}

/** A second member in a browser of their own. */
async function second(browser: Browser): Promise<Page> {
  await withDb(
    (sql) => sql`insert into members (email, name, role_id)
                 select ${GIL}, 'Gil Example', id from roles where built_in_key = 'admin'`,
  );
  await resetSignInLimits();
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await signInThroughUi(page, GIL);
  return page;
}

test.beforeAll(async ({ browser }) => {
  test.skip(test.info().project.name !== "desktop-light", "runs once");
  await clean();
  gil = await second(browser);
});
test.beforeEach(cleanDocs);
test.afterAll(async () => {
  await gil?.context().close();
  await clean();
});

test("two members write at once, see each other and end with the same text", async ({ page }) => {
  const id = await newDoc(page, "Together");
  await page.keyboard.type("First line");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second line");
  await saved(page);
  await openDoc(gil, id);
  await expect(page.getByText("Gil Example is here")).toBeVisible({ timeout: 20_000 });

  await line(page, "First").click();
  await toLineEnd(page);
  await line(gil, "Second").click();
  await toLineEnd(gil);
  await Promise.all([
    page.keyboard.type(" from Ada", { delay: 40 }),
    gil.keyboard.type(" from Gil", { delay: 40 }),
  ]);
  const both = ["p: First line from Ada", "p: Second line from Gil"];
  await expect.poll(() => blocks(page)).toEqual(both);
  await expect.poll(() => blocks(gil)).toEqual(both);
  await expect(text(page).locator(".doc-caret")).toContainText("Gil");
  await saved(page);
  await saved(gil);
});

test("a mention tells the other member, and a comment is answered and settled", async ({ page }) => {
  const id = await newDoc(page, "Who does it");
  await page.keyboard.type("Please @gil");
  await page.getByRole("option", { name: /Gil Example/ }).click();
  await saved(page);
  await gil.goto("/");
  await gil.getByRole("button", { name: /Notifications/ }).click();
  const notice = gil.getByRole("listitem").filter({ hasText: 'mentioned you in "Who does it"' });
  await notice.getByRole("link", { name: "Open" }).click();
  await gil.waitForURL(`**/docs/${id}#b-*`);

  await page.getByRole("button", { name: "Comments", exact: true }).click();
  await page.getByLabel("Comment on the doc").fill("Is Friday fine?");
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  await openDoc(gil, id);
  await gil.getByRole("button", { name: /Comments/ }).click();
  const theirs = gil.getByRole("dialog");
  await expect(theirs).toContainText("Is Friday fine?");
  await theirs.getByRole("button", { name: "Answer", exact: true }).click();
  await gil.keyboard.type("Friday is fine.");
  await gil.keyboard.press("ControlOrMeta+Enter");
  await expect(theirs).toContainText("Friday is fine.");
  await theirs.getByRole("button", { name: "Settle", exact: true }).click();
  await expect
    .poll(() =>
      withDb(async (sql) => {
        const rows =
          await sql`select settled_at from doc_comments where doc_id = ${id} and parent_id is null`;
        return rows[0]?.settled_at !== null;
      }),
    )
    .toBe(true);
});

test("without a connection the text stays in this browser, and joins that of others afterwards", async ({
  page,
  context,
}) => {
  const id = await newDoc(page, "On the train");
  await page.keyboard.type("Begin");
  await saved(page);
  await openDoc(gil, id);

  await context.setOffline(true);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Written in the tunnel");
  await expect(
    page
      .locator(".doc-page")
      .getByText(/Not saved. No connection/)
      .first(),
  ).toBeVisible({
    timeout: 15_000,
  });
  await line(gil, "Begin").click();
  await toLineEnd(gil);
  await gil.keyboard.type(" at nine");
  await saved(gil);

  // The page is closed before the connection is back. The text comes from this browser when the doc is opened again.
  await page.goto("about:blank");
  await context.setOffline(false);
  await openDoc(page, id);
  const both = ["p: Begin at nine", "p: Written in the tunnel"];
  await expect.poll(() => blocks(page), { timeout: 20_000 }).toEqual(both);
  await saved(page);
  await expect.poll(() => blocks(gil), { timeout: 20_000 }).toEqual(both);
});

test("an older version comes back, and what was there before is a version too", async ({ page }) => {
  const id = await newDoc(page, "Prices");
  await page.keyboard.type("Ninety");
  await saved(page);
  // The worker does this five minutes after the last change.
  await withDb(async (sql) => {
    await sql`insert into doc_versions (doc_id, title, body, member_id) select id, title, body, updated_by from docs where id = ${id}`;
    await sql`update docs set kept_version = version where id = ${id}`;
  });
  await openDoc(gil, id);
  await line(gil, "Ninety").click();
  await toLineEnd(gil);
  await gil.keyboard.type(" five");
  await saved(gil);
  await expect.poll(() => blocks(page), { timeout: 20_000 }).toEqual(["p: Ninety five"]);

  await docMenu(page, "Versions");
  const panel = page.getByRole("dialog");
  await panel.getByRole("button", { name: "Look at it" }).click();
  await page.getByRole("button", { name: "Bring this version back" }).click();
  await expect.poll(() => blocks(page), { timeout: 20_000 }).toEqual(["p: Ninety"]);
  await expect.poll(() => blocks(gil), { timeout: 20_000 }).toEqual(["p: Ninety"]);
  const kept = await withDb(
    (sql) => sql`select body from doc_versions where doc_id = ${id} order by created_at`,
  );
  expect(kept.map((v) => JSON.stringify(v.body).includes("Ninety five"))).toEqual([false, true]);
});

test("nobody writes in a locked doc, and a doc for one member is not there for others", async ({ page }) => {
  const id = await newDoc(page, "Rules");
  await page.keyboard.type("Be kind");
  await saved(page);
  await openDoc(gil, id);
  await docMenu(page, "Lock against changes");
  await expect(gil.getByText(/locked this doc/).first()).toBeVisible({ timeout: 20_000 });
  await expect(gil.locator(".doc-text")).toHaveAttribute("contenteditable", "false");
  await expect(title(gil)).toHaveAttribute("readonly", "");

  await page.goto("/docs");
  await page.getByRole("button", { name: "New doc only for me" }).click();
  await page.waitForURL((url) => /\/docs\/[0-9a-f-]{36}$/.test(url.pathname) && !url.pathname.endsWith(id));
  await expect(title(page)).toBeFocused();
  await page.keyboard.type("My own");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Only you/).first()).toBeVisible();
  await gil.goto(new URL(page.url()).pathname);
  await expect(gil.getByRole("heading", { name: "This doc is not here" })).toBeVisible();
  await gil.goto("/docs");
  await expect(gil.getByRole("link", { name: "Rules" }).first()).toBeVisible();
  await expect(gil.getByText("My own")).toHaveCount(0);
});
