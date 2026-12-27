import { expect, test, type Page } from "@playwright/test";
import { mockControl } from "../tools/mock-servers/src/client";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { markdownMode } from "./post-body";
import { withDb } from "./db";
import { approveMockInstallation } from "./github";

// Needs a web app wired to the mock GitHub.
const MOCK = process.env.E2E_GITHUB_MOCK_URL;
test.skip(!MOCK, "set E2E_GITHUB_MOCK_URL to the mock servers the web app talks to");

let postId = "";
let insertedConnection = false;
const PATH = "src/content/blog/histapp/sync-stock.md";
const DELETE_LABEL = "To confirm, type DELETE in the box below";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from posts where app_slug = 'histapp'`;
    await sql`delete from apps where slug = 'histapp'`;
    if (insertedConnection) {
      await sql`delete from repo_connection`;
      await sql`delete from github_installations`;
    }
  });
}

test.beforeEach(async () => {
  await mockControl(MOCK!).reset();
  await clean();
  await withDb(async (sql) => {
    const existing = await sql`select 1 from repo_connection`;
    if (existing.length === 0) {
      await sql`insert into repo_connection (id, installation_id, owner, repo, branch, status)
        values (1, '1001', 'example-org', 'example-store', 'main', 'connected')`;
      await approveMockInstallation(sql);
      insertedConnection = true;
    }
    await sql`insert into apps (slug, name, blog_enabled) values ('histapp', 'History App', true)`;
    const [row] =
      await sql`insert into posts (app_slug, slug, title, description, date, body, status, author_name)
      values ('histapp', 'sync-stock', 'Sync stock', 'How stock stays in step.', '2027-01-05', 'Version one', 'hidden', 'Ana')
      returning id`;
    postId = row!.id as string;
  });
});
test.afterAll(clean);

const files = async () => (await mockControl(MOCK!).githubFiles()).files;
const body = (page: Page) => page.locator("#post-body:visible");
const items = (page: Page) => page.locator('[data-testid="history-item"]:visible');

async function saveVersion(page: Page, text: string, nth: number) {
  await markdownMode(page);
  await body(page).fill(text);
  await page.getByRole("button", { name: "Save to GitHub" }).click();
  await expect(page.locator('[data-testid="autosave-status"]')).toContainText("Saved to GitHub");
  await expect.poll(async () => (await files())[PATH]).toContain(text);
  expect(nth).toBeGreaterThan(0);
}

async function threeVersions(page: Page) {
  await page.goto(`/posts/${postId}`);
  await saveVersion(page, "Version one", 1);
  await saveVersion(page, "Version two", 2);
  await saveVersion(page, "Version three", 3);
  await page.reload();
}

test("history lists every save, compares an older version with now, and restores it as a new commit", async ({
  page,
}) => {
  await threeVersions(page);
  await page.locator('[data-testid="history"]:visible summary').click();
  await expect(items(page)).toHaveCount(3);
  await expect(items(page).first()).toContainText("Current");
  await expect(items(page).first()).toContainText('Update post "Sync stock" (histapp)');

  // Compare "Version two" with now: it shows the change in words, not only in colour.
  await items(page).nth(1).getByRole("button", { name: "Compare with now" }).click();
  const diff = page.locator('[data-testid="history-diff"]:visible');
  await expect(diff).toContainText("1 line removed since");
  await expect(diff).toContainText("1 line added since");
  // "Since" reads from the older version to now: its text is removed, today's text is added.
  await expect(diff.locator('[data-kind="remove"]')).toContainText("Version two");
  await expect(diff.locator('[data-kind="add"]')).toContainText("Version three");

  // Restore it: a new commit, the file equals that version, the editor shows it after the reload.
  // The page reloads about a second after the result (so the editor loads the restored text): wait for it, because
  // the editor opens in visual mode and a mode switch made before the reload would be lost.
  const reloaded = page.waitForEvent("load");
  await items(page).nth(1).getByRole("button", { name: "Restore this version" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Restore this version" }).click();
  await expect(page.locator('[data-testid="history-result"]')).toContainText("Restored the version of");
  await expect.poll(async () => (await files())[PATH]).toContain("Version two");
  expect((await files())[PATH]).not.toContain("Version three");
  await reloaded;
  await markdownMode(page);
  await expect(body(page)).toHaveValue(/^Version two\n?$/, { timeout: 10_000 });
  await page.locator('[data-testid="history"]:visible summary').click();
  await expect(items(page)).toHaveCount(4);
  await expect(items(page).first()).toContainText("Restore the version of");
});

const openTrash = async (page: Page) => {
  await page
    .getByRole("navigation", { name: "Posts by status" })
    .getByRole("link", { name: "Trash", exact: true })
    .click();
  await page.waitForURL(/status=trash$/);
};

test("delete asks for the word DELETE, commits the delete, and the post can be restored from the trash", async ({
  page,
}) => {
  await threeVersions(page);
  await page.locator('[data-testid="delete"]:visible summary').click();
  await page.getByRole("button", { name: "Delete post" }).click();
  const dialog = page.getByRole("dialog");
  const confirm = dialog.getByRole("button", { name: "Delete post" });
  const word = dialog.getByLabel(DELETE_LABEL);
  await expect(confirm).toBeDisabled();
  await word.fill("delete");
  await expect(confirm).toBeDisabled();
  await word.fill("DELETE");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await page.waitForURL(/\/posts$/);
  expect((await files())[PATH]).toBeUndefined();
  await expect(page.locator('[data-testid="post-list"]:visible')).toHaveCount(0);

  await openTrash(page);
  const trash = page.locator('[data-testid="trash"]:visible');
  await expect(trash).toContainText("Sync stock");
  await trash.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByRole("heading", { name: "The trash is empty" })).toBeVisible({ timeout: 10_000 });
  expect((await files())[PATH]).toContain("Version three");
  await page.goto("/posts");
  await expect(page.locator('[data-testid="post-list"]:visible')).toContainText("Sync stock");
});

test("with several posts in the trash, Restore updates the list without a reload", async ({ page }) => {
  await withDb(async (sql) => {
    await sql`insert into posts (app_slug, slug, title, description, date, body, status, author_name)
      values ('histapp', 'sync-orders', 'Sync orders', 'How orders arrive.', '2027-01-06', 'Orders', 'hidden', 'Ana')`;
  });
  for (const title of ["Sync stock", "Sync orders"]) {
    await page.goto("/posts");
    await page.getByRole("link", { name: title }).first().click();
    await page.getByRole("button", { name: "Save to GitHub" }).click();
    await expect(page.locator('[data-testid="autosave-status"]')).toContainText("Saved to GitHub");
    await page.locator('[data-testid="delete"]:visible summary').click();
    await page.getByRole("button", { name: "Delete post" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(DELETE_LABEL).fill("DELETE");
    await dialog.getByRole("button", { name: "Delete post" }).click();
    await page.waitForURL(/\/posts$/);
  }

  await openTrash(page);
  const rows = page.locator('[data-testid="trash"]:visible tbody tr');
  await expect(rows).toHaveCount(2);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  expect(await seriousViolations(page)).toEqual([]);
  await page.getByRole("searchbox", { name: "Search posts" }).fill("orders");
  await expect(rows).toHaveCount(1);
  await page.getByRole("searchbox", { name: "Search posts" }).fill("");
  await expect(rows).toHaveCount(2);
  await rows.filter({ hasText: "Sync stock" }).getByRole("button").click();
  await expect(rows).toHaveCount(1, { timeout: 10_000 });
  await expect(rows).toContainText("Sync orders");
  await page.goto("/posts");
  await expect(page.locator('[data-testid="post-list"]:visible')).toContainText("Sync stock");
});

test("history, comparison and the delete dialog pass axe in both themes", async ({ page }) => {
  await threeVersions(page);
  for (const theme of THEMES) {
    await openInTheme(page, `/posts/${postId}`, theme);
    await page.locator('[data-testid="history"]:visible summary').click();
    await expect(items(page)).toHaveCount(3);
    await items(page).nth(1).getByRole("button", { name: "Compare with now" }).click();
    await expect(page.locator('[data-testid="history-diff"]:visible')).toBeVisible();
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    expect(await seriousViolations(page), theme).toEqual([]);
    await page.locator('[data-testid="delete"]:visible summary').click();
    await page.getByRole("button", { name: "Delete post" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.waitForTimeout(500);
    expect(await seriousViolations(page), `${theme} dialog`).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});
