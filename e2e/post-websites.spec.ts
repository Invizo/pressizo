import { expect, test, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";
import { openSnippet } from "./post-body";

/** Runs against the second web app: posts are kept in the Studio, and one post goes to several websites. */
const clean = () =>
  withDb(async (sql) => {
    await sql`delete from post_versions`;
    await sql`delete from post_revisions`;
    await sql`delete from posts`;
    await sql`delete from apps where slug in ('paper-boat', 'tin-kite', 'empty-shelf')`;
    await sql`delete from repo_connection`;
    await sql`delete from settings where key = 'posts.storage'`;
  });
let id = "";
test.beforeEach(async () => {
  await clean();
  await withDb(async (sql) => {
    await sql`insert into settings (key, value) values ('posts.storage', '"studio"')`;
    await sql`insert into apps (slug, name, blog_enabled) values
      ('paper-boat', 'Paper Boat', true), ('tin-kite', 'Tin Kite', true), ('empty-shelf', 'Empty Shelf', true)`;
    await sql`insert into app_terms (app_slug, kind, name) values
      ('paper-boat', 'category', 'Guides'), ('paper-boat', 'category', 'News'), ('paper-boat', 'tag', 'folding'),
      ('tin-kite', 'category', 'Workshop'), ('tin-kite', 'tag', 'wind'), ('tin-kite', 'tag', 'string')`;
    const [row] =
      await sql`insert into posts (app_slug, slug, title, description, date, body, category) values
      ('paper-boat', 'first-post', 'First post', 'A short one.', '2027-01-10', 'Hello **reader**.', 'Guides')
      returning id`;
    id = row!.id as string;
  });
});
test.afterAll(clean);

const shot = (page: Page, name: string) =>
  page.screenshot({
    path: `test-results/post-websites-${name}-${page.viewportSize()!.width}.png`,
    fullPage: true,
  });
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const row = (page: Page, app: string) => page.getByTestId(`website-${app}`);
const saved = async (page: Page) => {
  await page.getByRole("button", { name: "Save post" }).click();
  await expect(page.getByText(/^Saved \d/).first()).toBeVisible();
};
const sites = () =>
  withDb(
    (sql) =>
      sql`select app_slug, slug, category, tags, date::text as date from post_sites where post_id = ${id}`,
  ).then((rows) => rows.map((r) => ({ ...r })));

test("one post goes to two websites, each with its own category, tags, address and date", async ({
  page,
}) => {
  await page.goto(`/posts/${id}`);
  // The main website is chosen above; only the others can be ticked.
  await expect(page.getByTestId("websites").getByRole("checkbox")).toHaveCount(2);
  await expect(page.getByLabel("Main website")).toHaveValue("paper-boat");
  const kite = row(page, "tin-kite");
  await expect(kite.getByLabel("Category")).toHaveCount(0);

  await kite.getByRole("checkbox", { name: "Tin Kite" }).check();
  await expect(kite.getByLabel("Category").getByRole("option")).toHaveText(["No category", "Workshop"]);
  await kite.getByLabel("Category").selectOption("Workshop");
  await kite.getByRole("button", { name: "wind" }).click();
  await expect(kite.getByRole("button", { name: "wind" })).toHaveAttribute("aria-pressed", "true");
  await expect(kite.getByLabel("Tags", { exact: true })).toHaveValue("wind");
  await kite.locator("#post-slug-tin-kite").fill("kite-post");
  await kite.locator("#post-date-tin-kite").fill("2027-02-01");
  await expect(page.locator("#post-category")).toHaveValue("Guides");
  await saved(page);
  await expect
    .poll(sites)
    .toEqual([
      { app_slug: "tin-kite", slug: "kite-post", category: "Workshop", tags: ["wind"], date: "2027-02-01" },
    ]);

  await page.reload();
  await expect(kite.getByRole("checkbox", { name: "Tin Kite" })).toBeChecked();
  await expect(kite.getByLabel("Category")).toHaveValue("Workshop");

  // A wrong untick is taken back with everything it had.
  await kite.getByRole("checkbox", { name: "Tin Kite" }).uncheck();
  await expect(kite.getByLabel("Category")).toHaveCount(0);
  await kite.getByRole("checkbox", { name: "Tin Kite" }).check();
  await expect(kite.locator("#post-slug-tin-kite")).toHaveValue("kite-post");

  await kite.getByRole("checkbox", { name: "Tin Kite" }).uncheck();
  await page.getByRole("button", { name: "Save post" }).click();
  await expect.poll(sites).toEqual([]);
});

test("a category is added beside the list, and choosing another website shows its own", async ({ page }) => {
  await page.goto(`/posts/${id}`);
  const website = page.getByTestId("website");
  const category = website.getByLabel("Category", { exact: true });
  await website.getByRole("button", { name: "Add new category" }).click();
  await expect(website.getByLabel("New category name")).toBeFocused();
  await website.getByLabel("New category name").fill("guides");
  await page.keyboard.press("Enter");
  await expect(website.getByText('There is already a category "Guides".')).toBeVisible();
  await page.screenshot({ path: `test-results/post-category-new-${page.viewportSize()!.width}.png` });
  await website.getByLabel("New category name").fill("Paper tricks");
  await website.getByRole("button", { name: "Add", exact: true }).click();
  await expect(category).toHaveValue("Paper tricks");
  await expect(website.getByRole("button", { name: "Add new category" })).toBeFocused();
  await saved(page);
  await page.reload();
  await expect(category).toHaveValue("Paper tricks");
  await expect(category.getByRole("option")).toHaveText(["No category", "Guides", "News", "Paper tricks"]);
});

test("a website without categories offers to add the first one", async ({ page }) => {
  await withDb(
    (sql) =>
      sql`update posts set app_slug = 'empty-shelf', category = null, file_sha = null where id = ${id}`,
  );
  await page.goto(`/posts/${id}`);
  const website = page.getByTestId("website");
  await expect(website.getByText("Empty Shelf has no categories yet.")).toBeVisible();
  await website.getByRole("button", { name: "Add new category" }).click();
  await page.keyboard.type("Shelves");
  await page.keyboard.press("Enter");
  await expect(website.getByLabel("Category", { exact: true })).toHaveValue("Shelves");
  await website.getByLabel("Main website").selectOption("tin-kite");
  await expect(website.getByLabel("Category", { exact: true }).getByRole("option")).toHaveText([
    "No category",
    "Workshop",
  ]);
});

test("the SEO box scores the post for its focus keyword and is kept", async ({ page }) => {
  await page.goto(`/posts/${id}`);
  const seo = page.getByTestId("seo");
  await expect(seo.getByTestId("seo-score")).toHaveText("Add a focus keyword for a score");
  await seo.getByLabel("Focus keyword").fill("first post");
  await expect(seo.getByTestId("seo-score")).toContainText("/ 100");
  await expect(seo.getByTestId("seo-basic")).toContainText("The focus keyword is in the SEO title.");
  await openSnippet(page);
  await expect(page.locator("#post-slug-help")).toContainText("first-post");
  await saved(page);
  await page.reload();
  // A streamed page holds a hidden copy of the editor for a moment.
  await expect(page.locator("#post-slug")).toHaveCount(1);
  await expect(seo.getByLabel("Focus keyword")).toHaveValue("first post");
  await page.getByRole("button", { name: "Change link" }).click();
  await expect(page.locator("#post-slug:visible")).toBeFocused();
  await expect(page.locator("#post-slug:visible")).toBeInViewport({ ratio: 1 });
  await seo.getByRole("tab", { name: "Social" }).click();
  await expect(seo.getByTestId("social-preview")).toContainText("A short one.");
});

test("a missing address on another website is brought into view beside the text", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/save")) sent.push(r.url());
  });
  await page.goto(`/posts/${id}`);
  const kite = row(page, "tin-kite");
  await kite.getByRole("checkbox", { name: "Tin Kite" }).check();
  await kite.locator("#post-slug-tin-kite").fill("");
  await page.locator("#post-title").focus();
  await page.getByRole("button", { name: "Save post" }).click();
  await expect(kite.locator("#post-slug-tin-kite")).toBeFocused();
  await expect(kite.locator("#post-slug-tin-kite")).toBeInViewport({ ratio: 1 });
  await expect(kite.locator("#post-slug-tin-kite-error")).toBeInViewport({ ratio: 1 });
  expect(sent).toEqual([]);
  expect(await fits(page)).toBe(true);
  await page.screenshot({ path: `test-results/post-websites-missing-${page.viewportSize()!.width}.png` });
});

for (const theme of THEMES)
  test(`the websites of a post are accessible, work by keyboard and fit the screen (${theme})`, async ({
    page,
  }) => {
    await openInTheme(page, `/posts/${id}`, theme);
    const box = row(page, "tin-kite").getByRole("checkbox", { name: "Tin Kite" });
    await box.focus();
    await page.keyboard.press("Space");
    await expect(box).toBeChecked();
    await row(page, "empty-shelf").getByRole("checkbox", { name: "Empty Shelf" }).check();
    await expect(row(page, "empty-shelf")).toContainText("Empty Shelf has no categories yet");
    await row(page, "tin-kite").getByRole("button", { name: "string" }).click();
    for (const width of [page.viewportSize()!.width, 768]) {
      await page.setViewportSize({ width, height: 900 });
      // Scrolled, a field can lie half under the header, and axe measures the half that is left.
      await page.evaluate(() => window.scrollTo(0, 0));
      expect(await seriousViolations(page)).toEqual([]);
      expect(await fits(page)).toBe(true);
      await shot(page, theme);
    }
    await page.getByTestId("websites").screenshot({ path: `test-results/post-websites-card-${theme}.png` });
  });
