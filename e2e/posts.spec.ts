import { expect, test, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { openSnippet } from "./post-body";
import { withDb } from "./db";
import { resetSignInLimits, signInThroughUi } from "./signin-helpers";

const WRITER = "posts-writer@example.com";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from posts where app_slug in ('postsa', 'postsb')`;
    await sql`delete from members where email = ${WRITER}`;
    await sql`delete from apps where slug in ('postsa', 'postsb')`;
  });
}

test.beforeEach(async () => {
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled) values ('postsa', 'Posts A', true), ('postsb', 'Posts B', true)`;
    await sql`insert into posts (app_slug, slug, title, date, status, author_name) values
      ('postsa', 'one', 'Alpha waiting', '2027-01-05', 'in_review', 'Ana'),
      ('postsa', 'two', 'Alpha live', '2027-01-04', 'visible', 'Ben'),
      ('postsb', 'three', 'Bravo hidden', '2027-01-03', 'hidden', 'Ana')`;
    const [role] = await sql`select id from roles where built_in_key = 'writer'`;
    await sql`insert into members (email, name, role_id, app_scope) values (${WRITER}, 'Wren', ${role!.id}, ${["postsa"]})`;
  });
});
test.afterAll(clean);

test("the list filters by status, has real empty states and no overflow, in both themes", async ({
  page,
}) => {
  for (const theme of THEMES) {
    await openInTheme(page, "/posts", theme);
    await expect(page.locator("h1:visible")).toHaveText("Posts");
    await expect(page.locator('[data-testid="post-list"]:visible')).toContainText("Alpha waiting");
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    expect(await seriousViolations(page)).toEqual([]);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.goto("/posts?app=postsa&status=in_review");
  const list = page.locator('[data-testid="post-list"]:visible');
  await expect(list).toContainText("Alpha waiting");
  await expect(list).not.toContainText("Alpha live");
  await expect(list).not.toContainText("Bravo hidden");

  await page.goto("/posts?q=zzz-nothing");
  await expect(page.getByRole("heading", { name: "No posts match" })).toBeVisible();
});

test("the Drafts tab lists only the drafts, keeps its filters and says when there are none", async ({
  page,
}) => {
  await withDb(
    (sql) => sql`insert into posts (app_slug, slug, title, date, status, author_name) values
      ('postsa', 'four', 'Alpha draft', '2027-01-02', 'hidden', 'Ben')`,
  );
  for (const theme of THEMES) {
    await openInTheme(page, "/posts?status=hidden&q=a", theme);
    await expect(
      page.getByRole("navigation", { name: "Posts by status" }).getByRole("link", { name: "Drafts" }),
    ).toHaveAttribute("aria-current", "page");
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    expect(await seriousViolations(page)).toEqual([]);
  }
  const list = page.locator('[data-testid="post-list"]:visible');
  await expect(list).toContainText("Alpha draft");
  await expect(list).toContainText("Bravo hidden");
  await expect(list).not.toContainText("Alpha waiting");
  await expect(list).not.toContainText("Alpha live");

  await page.locator("#posts-app:visible").selectOption("postsa");
  await expect(page).toHaveURL(/\/posts\?q=a&app=postsa&status=hidden$/);
  await expect(list).not.toContainText("Bravo hidden");
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/posts\?status=hidden$/);
  await expect(list).toContainText("Bravo hidden");

  await page.goto("/posts?status=hidden&q=zzz-nothing");
  await expect(page.getByRole("heading", { name: "No posts match" })).toBeVisible();
  await withDb((sql) => sql`update posts set status = 'visible' where app_slug in ('postsa', 'postsb')`);
  // The address Drafts had when it was a page of its own still opens it.
  await page.goto("/posts/drafts");
  await expect(page).toHaveURL(/\/posts\?status=hidden$/);
  await expect(page.getByRole("heading", { name: "No drafts" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Write a post" }).first()).toBeVisible();
});

test("an app with no posts says so and offers Write a post", async ({ page }) => {
  await withDb((sql) => sql`delete from posts where app_slug in ('postsa', 'postsb')`);
  await page.goto("/posts");
  await expect(page.getByRole("heading", { name: "No posts yet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Write a post" }).first()).toBeVisible();
});

test("a Writer scoped to one app sees only that app's posts and cannot open another's", async ({
  browser,
  baseURL,
}) => {
  await resetSignInLimits();
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await signInThroughUi(page, WRITER);
  await page.goto("/posts");
  const list = page.locator('[data-testid="post-list"]:visible');
  await expect(list).toContainText("Alpha waiting");
  await expect(list).toContainText("Alpha live");
  await expect(list).not.toContainText("Bravo hidden");
  await expect(page.locator("#posts-app:visible")).not.toContainText("Posts B");

  const [other] = await withDb((sql) => sql`select id from posts where slug = 'three'`);
  await page.goto(`/posts/${other!.id}`);
  // The same words as for a post that does not exist, so they do not tell that this one does.
  await expect(page.locator("h1:visible")).toHaveText("Post not found");
  await expect(page.locator("body")).not.toContainText("Bravo hidden");
  const hidden = await page.locator("main").innerText();
  await page.goto("/posts/00000000-0000-4000-8000-000000000000");
  await expect(page.locator("h1:visible")).toHaveText("Post not found");
  expect(await page.locator("main").innerText()).toBe(hidden);
  await page.locator("main").getByRole("link", { name: "Go to Posts" }).click();
  await expect(page.locator("h1:visible")).toHaveText("Posts");
  const api = await context.request.get("/api/posts");
  expect([404, 405]).toContain(api.status());
  await context.close();
});

const EDITOR = /\/posts\/[0-9a-f-]{36}/;
const saved = (page: Page) =>
  expect(page.locator('[data-testid="autosave-status"]:visible')).toContainText("Draft saved", {
    timeout: 10_000,
  });

test("Write a post opens the editor at once, and the app is chosen in its settings", async ({ page }) => {
  await page.goto("/posts?app=postsa");
  await page.getByRole("button", { name: "Write a post" }).first().click();
  await page.waitForURL(EDITOR);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#post-title")).toBeFocused();
  const id = new URL(page.url()).pathname.split("/").pop()!;
  const post = async () =>
    (await withDb((sql) => sql`select app_slug, slug, title, status from posts where id = ${id}`))[0];

  const settings = page.getByRole("region", { name: "Post settings" });
  const app = settings.getByLabel("App", { exact: true });
  await expect(app).toHaveValue("postsa");
  await page.locator("#post-title").fill("Sync stock levels");
  await expect(page.locator("#post-slug")).toHaveValue("sync-stock-levels");
  await saved(page);
  await expect(page.locator("h1:visible")).toHaveText("Sync stock levels");
  expect(await post()).toEqual({
    app_slug: "postsa",
    slug: "sync-stock-levels",
    title: "Sync stock levels",
    status: "hidden",
  });

  await app.selectOption("postsb");
  await expect.poll(async () => (await post())?.app_slug).toBe("postsb");
  await expect(page.locator("#post-title")).toHaveValue("Sync stock levels");
  await page.reload();
  // A streamed page holds a hidden copy of the editor for a moment.
  await expect(page.locator("#post-app:visible")).toHaveValue("postsb");
  await expect(page.locator("#post-title:visible")).toHaveValue("Sync stock levels");
});

test("a post nobody typed in is not listed, and a taken address gets the next free one", async ({ page }) => {
  await page.goto("/posts?app=postsa");
  await page.getByRole("button", { name: "Write a post" }).first().click();
  await page.waitForURL(EDITOR);
  await page.goto("/posts?app=postsa");
  await expect(page.locator('[data-testid="post-list"]:visible tbody tr')).toHaveCount(2);

  await withDb((sql) => sql`update posts set slug = 'alpha-live' where slug = 'two'`);
  await page.getByRole("button", { name: "Write a post" }).first().click();
  await page.waitForURL(EDITOR);
  await page.locator("#post-title").fill("Alpha live");
  await expect(page.locator("#post-slug")).toHaveValue("alpha-live-2", { timeout: 10_000 });
  await openSnippet(page);
  await page.locator("#post-slug").fill("my-own-address");
  await page.locator("#post-title").fill("Alpha live again");
  await expect(page.locator("#post-slug")).toHaveValue("my-own-address");
});

test("a post on GitHub moves to another app only after a yes, and a refusal says why", async ({ page }) => {
  const [row] = await withDb(
    (sql) => sql`update posts set file_sha = 'on-github' where slug = 'three' returning id`,
  );
  // The commit itself is covered by move.int.test.ts; here GitHub is not connected.
  const asked: unknown[] = [];
  await page.route("**/api/posts/*/move", async (route) => {
    asked.push(route.request().postDataJSON());
    await route.fulfill({ status: 409, json: { error: "conflict", message: "Nothing was moved." } });
  });
  await page.goto(`/posts/${row!.id}`);
  await page.waitForLoadState("networkidle"); // Before that the page does not notice a choice.
  const app = page.locator("#post-app:visible");
  await expect(app).toHaveValue("postsb");
  await app.selectOption("postsa");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Move this post to Posts A?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(app).toHaveValue("postsb");
  expect(asked).toEqual([]);
  await app.selectOption("postsa");
  await dialog.getByRole("button", { name: "Move post" }).click();
  await expect(page.getByText("Nothing was moved.")).toBeVisible();
  expect(asked).toEqual([{ app: "postsa" }]);
});

test("the empty editor passes axe and has no overflow in both themes", async ({ page }) => {
  await page.goto("/posts");
  await page.getByRole("button", { name: "Write a post" }).first().click();
  await page.waitForURL(EDITOR);
  const { pathname } = new URL(page.url());
  for (const theme of THEMES) {
    await openInTheme(page, pathname, theme);
    await expect(page.locator("#post-app:visible")).toBeVisible();
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    expect(await seriousViolations(page)).toEqual([]);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
