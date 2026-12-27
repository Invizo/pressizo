import { expect, test, type Page } from "@playwright/test";
import { mockControl } from "../tools/mock-servers/src/client";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";
import { approveMockInstallation } from "./github";

// The actions on selected posts commit to GitHub, so this spec needs the mock GitHub.
const MOCK = process.env.E2E_GITHUB_MOCK_URL;
test.skip(!MOCK, "set E2E_GITHUB_MOCK_URL to the mock servers the web app talks to");

const LIST = "/posts?app=tableapp";
let insertedConnection = false;

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from posts where app_slug = 'tableapp'`;
    await sql`delete from apps where slug = 'tableapp'`;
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
    await sql`insert into apps (slug, name, blog_enabled) values ('tableapp', 'Table App', true)`;
    await sql`insert into posts (app_slug, slug, title, description, date, body, status, scheduled_at, author_name, updated_at) values
      ('tableapp', 'one', 'Beta stock', 'About stock.', '2027-03-01', 'Text.', 'scheduled', '2099-03-01T08:00:00Z', 'Ana', '2026-12-01T10:00:00Z'),
      ('tableapp', 'two', 'Alpha prices', 'About prices.', '2027-01-05', 'Text.', 'hidden', null, 'Ben', '2026-12-03T10:00:00Z'),
      ('tableapp', 'three', 'Gamma orders', '', '2027-02-05', 'Text.', 'hidden', null, 'Ana', '2026-12-02T10:00:00Z')`;
  });
});
test.afterAll(clean);

const list = (page: Page) => page.locator('[data-testid="post-list"]:visible');
const titles = (page: Page) => list(page).locator("tbody a");
const statuses = async () =>
  Object.fromEntries(
    (await withDb((sql) => sql`select slug, status from posts where app_slug = 'tableapp'`)).map((r) => [
      r.slug,
      r.status,
    ]),
  );

test("tabs, search and order change the list and the address, and Back undoes them", async ({
  page,
  isMobile,
}) => {
  await page.goto(LIST);
  await expect(titles(page)).toHaveText(["Alpha prices", "Gamma orders", "Beta stock"]);

  if (isMobile) await page.getByLabel("Sort:").selectOption("title-asc");
  else await list(page).getByRole("link", { name: "Post", exact: true }).click();
  await expect(page).toHaveURL(/sort=title&dir=asc/);
  await expect(titles(page)).toHaveText(["Alpha prices", "Beta stock", "Gamma orders"]);

  const tabs = page.getByRole("navigation", { name: "Posts by status" });
  await tabs.getByRole("link", { name: "Scheduled" }).click();
  await expect(titles(page)).toHaveText(["Beta stock"]);
  await expect(list(page)).toContainText("1 Mar 2099, 09:00");
  await expect(tabs.getByRole("link", { name: "Scheduled" })).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/app=tableapp&status=scheduled&sort=title&dir=asc/);
  await page.goBack();
  await expect(titles(page)).toHaveCount(3);

  const search = page.getByRole("searchbox", { name: "Search posts" });
  await search.pressSequentially("gamma", { delay: 120 });
  await expect(titles(page)).toHaveText(["Gamma orders"]);
  await expect(search).toHaveValue("gamma");
  await expect(search).toBeFocused();
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(search).toHaveValue("");
  await expect(page).not.toHaveURL(/q=/);

  await page.goto(LIST);
  await list(page).getByText("Draft", { exact: true }).first().click();
  await expect(page).toHaveURL(/\/posts\/[0-9a-f-]{36}$/);
});

test("Publish for selected posts asks first, then says which one failed and why", async ({ page }) => {
  await page.goto(LIST);
  await page.getByRole("checkbox", { name: "Select all posts on this page" }).check();
  await expect(page.getByText("3 selected")).toBeVisible();
  await expect(page.getByRole("button", { name: "Switch to draft", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Publish 3 posts?");
  expect(await statuses()).toEqual({ one: "scheduled", two: "hidden", three: "hidden" });

  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  // "Gamma orders" has no description, which the site's checks refuse.
  await expect(dialog.getByRole("alert")).toContainText("Gamma orders");
  await expect(dialog.getByRole("alert")).not.toContainText("Alpha prices");
  expect(await statuses()).toEqual({ one: "visible", two: "visible", three: "hidden" });
  const { files } = await mockControl(MOCK!).githubFiles();
  expect(files["src/content/blog/tableapp/two.md"]).toContain("draft: false");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByText("1 selected")).toBeVisible();
});

test("Cancel schedule leaves the post hidden and gives the keyboard back to the table", async ({ page }) => {
  await page.goto(LIST);
  await page.getByRole("checkbox", { name: "Select Beta stock" }).check();
  await page.getByRole("button", { name: "Cancel schedule" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel schedule" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("1 schedule cancelled", { exact: true }).first()).toBeVisible();
  await expect(list(page)).not.toContainText("Scheduled");
  await expect(page.getByRole("checkbox", { name: "Select all posts on this page" })).toBeFocused();
  expect((await statuses()).one).toBe("hidden");
});

test("the table, a selection and its question pass axe in both themes and never scroll the page sideways", async ({
  page,
}, info) => {
  for (const theme of THEMES) {
    await openInTheme(page, LIST, theme);
    await expect(titles(page)).toHaveCount(3);
    expect(await seriousViolations(page)).toEqual([]);
    await info.attach(`table-${theme}`, { body: await page.screenshot(), contentType: "image/png" });
    await page.getByRole("checkbox", { name: "Select Beta stock" }).check();
    expect(await seriousViolations(page)).toEqual([]);
    await info.attach(`selected-${theme}`, { body: await page.screenshot(), contentType: "image/png" });
    await page.getByRole("button", { name: "Cancel schedule" }).click();
    expect(await seriousViolations(page)).toEqual([]);
    await info.attach(`dialog-${theme}`, { body: await page.screenshot(), contentType: "image/png" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const region = page.getByRole("region", { name: "Posts", includeHidden: true });
    expect(await region.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});
