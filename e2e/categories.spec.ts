import { expect, test } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";

const clean = () =>
  withDb(async (sql) => {
    await sql`delete from posts where app_slug in ('paper-boat', 'tin-kite')`;
    await sql`delete from apps where slug in ('paper-boat', 'tin-kite')`;
  });
test.beforeEach(async () => {
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled) values
      ('paper-boat', 'Paper Boat', true), ('tin-kite', 'Tin Kite', true)`;
    await sql`insert into app_terms (app_slug, kind, name) values
      ('paper-boat', 'category', 'Guides'), ('tin-kite', 'category', 'Workshop')`;
    await sql`insert into posts (app_slug, slug, title, date, category) values
      ('paper-boat', 'first', 'First', '2027-01-10', 'Guides'), ('paper-boat', 'second', 'Second', '2027-01-11', 'Guides')`;
  });
});
test.afterAll(clean);

test("each website has its own categories and tags: add, refuse a second one, rename, remove", async ({
  page,
}) => {
  await page.goto("/categories?app=paper-boat");
  const website = page.getByLabel("Website", { exact: true });
  await expect(website).toHaveValue("paper-boat");
  await expect(page.getByRole("row", { name: /^Guides 2/ })).toBeVisible();

  const category = page.getByLabel("New category");
  await category.fill("News");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("row", { name: /^News 0/ })).toBeVisible();
  await expect(category).toBeFocused();
  await expect(category).toHaveValue("");
  await category.fill("guides");
  await page.getByRole("button", { name: "Add category" }).click();
  await expect(page.getByText('There is already a category "Guides".')).toBeVisible();

  await page.getByRole("button", { name: "Rename News" }).click();
  await page.getByLabel("New name for News").fill("Notes");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Rename Notes" })).toBeFocused();
  await page.getByRole("button", { name: "Remove Notes" }).click();
  await expect(page.getByRole("row", { name: /^Notes/ })).toHaveCount(0);

  await website.selectOption("tin-kite");
  await expect(page.getByRole("row", { name: /^Workshop 0/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Guides/ })).toHaveCount(0);

  await page.getByRole("link", { name: "Tags", exact: true }).click();
  await page.getByLabel("New tag").fill("wind");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("row", { name: /^wind 0/ })).toBeVisible();
  await expect(website).toHaveValue("tin-kite");
  await page.reload();
  await expect(page.getByRole("row", { name: /^wind 0/ })).toBeVisible();
});

for (const theme of THEMES)
  test(`the page is accessible and fits the screen (${theme})`, async ({ page }, info) => {
    await openInTheme(page, "/categories?app=paper-boat", theme);
    await expect(page.getByRole("row", { name: /^Guides 2/ })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await page.getByRole("button", { name: "Rename Guides" }).click();
    expect(await seriousViolations(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.screenshot({ path: `test-results/categories-${theme}-${info.project.name}.png` });
  });
