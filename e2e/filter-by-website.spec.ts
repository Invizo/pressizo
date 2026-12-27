import { expect, test, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";

/** One choice of website for the switcher and the lists, and posts that are on several websites. */
const APPS = ["paper-boat", "tin-kite", "empty-shelf", "glass-garden"];
const clean = () =>
  withDb(async (sql) => {
    await sql`delete from posts where app_slug = any(${APPS})`;
    await sql`delete from apps where slug = any(${APPS})`;
  });
test.beforeEach(async () => {
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled) values
      ('paper-boat', 'Paper Boat', true), ('tin-kite', 'Tin Kite', true),
      ('empty-shelf', 'Empty Shelf', true), ('glass-garden', 'Glass Garden', false)`;
    const rows =
      await sql`insert into posts (app_slug, slug, title, date, body, status, author_name, updated_at) values
      ('paper-boat', 'folding', 'Folding a boat', '2027-01-10', 'Text.', 'visible', 'Ana', '2026-12-04T10:00:00Z'),
      ('paper-boat', 'everywhere', 'Opening hours', '2027-01-12', 'Text.', 'visible', 'Ana', '2026-12-03T10:00:00Z'),
      ('tin-kite', 'wind', 'Reading the wind', '2027-01-14', 'Text.', 'hidden', 'Ben', '2026-12-02T10:00:00Z')
      returning id, slug`;
    const id = (slug: string) => rows.find((r) => r.slug === slug)!.id as string;
    await sql`insert into post_sites (post_id, app_slug, slug, date) values
      (${id("everywhere")}, 'tin-kite', 'hours', '2027-01-20'),
      (${id("everywhere")}, 'empty-shelf', 'hours', '2027-01-21')`;
  });
});
test.afterAll(clean);

const list = (page: Page) => page.locator('[data-testid="post-list"]:visible');
const titles = (page: Page) => list(page).locator("tbody a");
const filter = (page: Page) => page.getByRole("main").locator('select[name="app"]');
/** The switcher stands in the sidebar, on a phone in the menu. */
async function switcher(page: Page) {
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  if (await menu.isVisible()) await menu.click();
  return page.getByRole("button", { name: /^App: / });
}
const closeMenu = async (page: Page) => {
  const menu = page.getByRole("dialog", { name: "Menu" });
  if (await menu.isVisible()) await menu.getByRole("button", { name: /^Close/ }).click();
  await expect(menu).toHaveCount(0);
};
async function switcherSays(page: Page, name: string) {
  await expect(await switcher(page)).toHaveAccessibleName(`App: ${name}`);
  await closeMenu(page);
}
async function pick(page: Page, name: string) {
  await (await switcher(page)).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
  await expect(page.getByRole("button", { name: `App: ${name}` })).toBeVisible();
  await closeMenu(page);
}

test("the switcher filters Posts and Calendar, also by a website that is not the main one", async ({
  page,
}) => {
  await page.goto("/posts");
  await expect(titles(page)).toHaveText(["Folding a boat", "Opening hours", "Reading the wind"]);
  await expect(list(page)).toContainText("Paper Boat, Empty Shelf and 1 more");

  await pick(page, "Tin Kite");
  await expect(titles(page)).toHaveText(["Opening hours", "Reading the wind"]);
  await expect(filter(page)).toHaveValue("tin-kite");
  await expect(list(page)).toContainText("Paper Boat, Tin Kite and 1 more");
  // The date it has on that website.
  await expect(list(page).getByRole("row", { name: /Opening hours/ })).toContainText("20 Jan 2027");

  await page
    .getByRole("navigation", { name: "Posts by status" })
    .getByRole("link", { name: "Drafts" })
    .click();
  await expect(titles(page)).toHaveText(["Reading the wind"]);

  await page.goto("/calendar?view=month&date=2027-01-15");
  await expect(filter(page)).toHaveValue("tin-kite");
  await expect(page.getByTestId("calendar-item")).toHaveCount(1);
  await expect(page.getByTestId("calendar-item")).toContainText("Opening hours");
  await page.getByTestId("calendar-item").click();
  await expect(page.getByRole("dialog")).toContainText("Paper Boat, Tin Kite and 1 more");
  await expect(page.getByRole("dialog")).toContainText("Wednesday 20 January");
});

test("a choice on a page counts everywhere, Back included, until it is cleared", async ({ page }) => {
  await page.goto("/posts");
  await expect(async () => {
    await filter(page).selectOption({ label: "Empty Shelf" });
    await expect(page).toHaveURL(/app=empty-shelf/, { timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await expect(titles(page)).toHaveText(["Opening hours"]);
  await switcherSays(page, "Empty Shelf");

  // Back leaves the address without the app; the page and the switcher still agree.
  await page.goBack();
  await expect(page).toHaveURL(/\/posts$/);
  await expect(titles(page)).toHaveText(["Opening hours"]);
  await expect(filter(page)).toHaveValue("empty-shelf");

  // An address that names an app wins, here and in the switcher.
  await page.goto("/posts?app=paper-boat");
  await expect(titles(page)).toHaveText(["Folding a boat", "Opening hours"]);
  await switcherSays(page, "Paper Boat");

  await page.goto("/posts");
  await expect(filter(page)).toHaveValue("empty-shelf");
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(titles(page)).toHaveCount(3);
  await switcherSays(page, "All apps");
  await page.reload();
  await expect(titles(page)).toHaveCount(3);
});

test("a chosen app whose blog is off gives an empty list that says so, and one that is gone gives all", async ({
  page,
}) => {
  await page.goto("/posts");
  await pick(page, "Glass Garden");
  await expect(page.getByRole("main")).toContainText("No posts match");
  await expect(filter(page)).toHaveValue("glass-garden");
  await withDb((sql) => sql`delete from apps where slug = 'glass-garden'`);
  await page.reload();
  await expect(titles(page)).toHaveCount(3);
  await switcherSays(page, "All apps");
});

for (const theme of THEMES)
  test(`the filtered lists are accessible and fit the screen (${theme})`, async ({ page }) => {
    await openInTheme(page, "/posts", theme);
    const width = page.viewportSize()!.width;
    const look = async (name: string) => {
      expect(await seriousViolations(page)).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
      await page.screenshot({ path: `test-results/website-filter-${name}-${theme}-${width}.png` });
    };
    await expect(titles(page)).toHaveCount(3);
    await look("all");
    await pick(page, "Tin Kite");
    await expect(titles(page)).toHaveCount(2);
    await look("one");
    await (await switcher(page)).click();
    await expect(page.getByRole("menuitemradio", { name: "Tin Kite" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.screenshot({ path: `test-results/website-filter-menu-${theme}-${width}.png` });
  });
