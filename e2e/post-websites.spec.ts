import { expect, test, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";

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
  // The main website is ticked for good and comes first; the others follow by name.
  await expect(page.getByTestId("websites").getByRole("checkbox")).toHaveCount(3);
  await expect(page.locator("#post-website-paper-boat")).toBeChecked();
  await expect(page.locator("#post-website-paper-boat")).toBeDisabled();
  await expect(page.getByTestId("websites").getByRole("listitem").first()).toContainText("Paper Boat");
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
  await expect(row(page, "paper-boat").getByLabel("Category")).toHaveValue("Guides");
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
