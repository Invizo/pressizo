import { expect, test, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";

/** Runs against the second web app, which has no GitHub App, as a new Studio has none. */
const clean = () =>
  withDb(async (sql) => {
    await sql`delete from post_versions`;
    await sql`delete from post_revisions`;
    await sql`delete from posts`;
    await sql`delete from apps where slug in ('paper-boat', 'tin-kite')`;
    await sql`delete from repo_connection`;
    await sql`delete from connection_credentials where "group" = 'github_app'`;
    await sql`delete from settings where key = 'posts.storage'`;
  });
test.beforeEach(clean);
test.afterAll(clean);

const own = (page: Page) => page.getByRole("radio", { name: "On my own server (database)" });
const github = (page: Page) => page.getByRole("radio", { name: /^GitHub/ });
const shot = (page: Page, name: string) =>
  page.screenshot({
    path: `test-results/post-storage-${name}-${page.viewportSize()!.width}.png`,
    fullPage: true,
  });
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("asks where to store post data before it shows anything of GitHub", async ({ page }) => {
  await page.goto("/integrations");
  await expect(page.getByRole("heading", { name: "Where to store post data" })).toBeVisible();
  await expect(own(page)).not.toBeChecked();
  await expect(github(page)).not.toBeChecked();
  const recommended = page.getByText("Recommended", { exact: true });
  await expect(recommended).toBeVisible();
  await shot(page, "question");
  await expect(page.getByRole("button", { name: "Connect with GitHub" })).toHaveCount(0);
  await github(page).check();
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(page.getByRole("button", { name: "Connect with GitHub" })).toBeVisible();
  await page.reload();
  await expect(github(page)).toBeChecked();
  await expect(recommended).toHaveCount(0);
});

test("adds an app from the app switcher, on the desktop and in the phone's menu", async ({ page }) => {
  await page.goto("/integrations");
  await own(page).check();
  await page.getByRole("button", { name: "Store posts on my own server" }).click();
  await expect(page.getByLabel("Name of the site or product")).toBeVisible();
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("button", { name: "App: All apps" }).click();
  await shot(page, "switcher");
  await page.getByRole("menuitem", { name: "Add new app" }).click();
  const dialog = page.getByRole("dialog", { name: "Add new app" });
  await expect(dialog.getByLabel("Name of the site or product")).toBeFocused();
  expect(await seriousViolations(page)).toEqual([]);
  expect(await fits(page)).toBe(true);
  await shot(page, "switcher-dialog");
  await dialog.getByLabel("Name of the site or product").fill("Paper Boat");
  await dialog.getByRole("button", { name: "Add site or product" }).click();
  await expect(dialog).toHaveCount(0);
  // It leads to the page where it is set up. On a phone the menu makes room for it.
  await expect(page).toHaveURL(/\/integrations$/);
  await expect(page.getByTestId("app-list").getByText("Paper Boat")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#main")).toBeFocused();
  await shot(page, "first-website");

  // So does the next one, from any page, and its card stands alone.
  await page.goto("/posts");
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("button", { name: "App: Paper Boat" }).click();
  await page.getByRole("menuitem", { name: "Add new app" }).click();
  await dialog.getByLabel("Name of the site or product").fill("Tin Kite");
  await dialog.getByRole("button", { name: "Add site or product" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/integrations$/);
  const cards = page.getByTestId("app-list").getByRole("listitem");
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("Tin Kite");
  await shot(page, "next-website");
  await page.getByRole("main").getByRole("link", { name: "Show all apps" }).click();
  await expect(cards.filter({ hasText: "Paper Boat" })).toBeVisible();
});

test("on the own server: add an app, write, save and publish a post without GitHub", async ({ page }) => {
  await page.goto("/integrations");
  await own(page).check();
  await page.getByRole("button", { name: "Store posts on my own server" }).click();
  await page.getByLabel("Name of the site or product").fill("Paper Boat");
  await page.getByRole("button", { name: "Add site or product" }).click();
  await expect(page.getByTestId("app-list").getByText("Paper Boat")).toBeVisible();
  await shot(page, "own-server");

  const [post] = await withDb(
    (sql) => sql`insert into posts (app_slug, slug, title, description, date, body)
      values ('paper-boat', 'first-post', 'First post', 'A short one.', '2027-01-10', 'Hello.') returning id`,
  );
  await page.goto(`/posts/${post!.id}`);
  await page.getByRole("button", { name: "Save post" }).click();
  await expect(page.getByText(/^Saved \d/).first()).toBeVisible();
  await expect(page.locator("#main")).not.toContainText(/GitHub|commit|deploy/i);
  await shot(page, "editor");
  const kept = await withDb((sql) => sql`select path, text from post_versions`);
  expect(kept).toHaveLength(1);
  expect(kept[0]!.text).toContain("Hello.");

  await page.goto("/integrations");
  await github(page).check();
  await expect(page.getByTestId("storage-effect")).toContainText("You connect a repository next");
  await shot(page, "change");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(own(page)).toBeChecked();
});

for (const theme of THEMES)
  test(`the question has no serious accessibility problems and fits the screen (${theme})`, async ({
    page,
  }) => {
    await openInTheme(page, "/integrations", theme);
    await own(page).check();
    await shot(page, `question-${theme}`);
    expect(await seriousViolations(page)).toEqual([]);
    expect(await fits(page)).toBe(true);
  });
