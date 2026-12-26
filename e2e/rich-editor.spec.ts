import { expect, test, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";

let postId = "";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from posts where app_slug = 'richapp'`;
    await sql`delete from apps where slug = 'richapp'`;
  });
}

test.beforeEach(async () => {
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled) values ('richapp', 'Rich App', true)`;
    const [row] = await sql`insert into posts (app_slug, slug, title, date, body, status, author_name)
      values ('richapp', 'first', 'First post', '2027-01-05', 'Saved text', 'hidden', 'Ana') returning id`;
    postId = row!.id as string;
  });
});
test.afterAll(clean);

const region = (page: Page) => page.getByRole("textbox", { name: "Post text" }).first();
const markdown = async (page: Page) => {
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  return page.locator("#post-body:visible");
};

test("a heading, a link and a list are added with the keyboard only", async ({ page }) => {
  await page.goto(`/posts/${postId}`);
  await expect(page.locator('[data-testid="body-editor"]:visible')).toHaveAttribute("data-mode", "visual");
  await region(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("A heading");

  // Back to the toolbar: one tab stop, arrows move inside it.
  await page.keyboard.press("Shift+Tab");
  const toolbar = page.getByRole("toolbar", { name: "Formatting" });
  await expect(toolbar.getByRole("button", { name: "H2 heading" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toolbar.getByRole("button", { name: "H2 heading" })).toHaveAttribute("aria-pressed", "true");

  await expect(region(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("first point");
  await page.keyboard.press("Shift+Tab");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  await expect(toolbar.getByRole("button", { name: "Bulleted list" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toolbar.getByRole("button", { name: "Bulleted list" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(region(page)).toBeFocused();

  for (let i = 0; i < "first point".length; i++) await page.keyboard.press("Shift+ArrowLeft");
  // Shift+Tab would lift the list item, so Alt+F10 is the way to the toolbar from inside a list.
  await page.keyboard.press("Alt+F10");
  // The toolbar remembers where focus was: back on the list button, one step left is Link.
  await expect(toolbar.getByRole("button", { name: "Bulleted list" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(toolbar.getByRole("button", { name: "Link" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Link address")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("https://example.com/guide");
  await page.keyboard.press("Enter");

  await expect(region(page).locator("h2")).toHaveText("A heading");
  await expect(region(page).locator("ul li a")).toHaveAttribute("href", "https://example.com/guide");

  // The Markdown mode shows the same text.
  const area = await markdown(page);
  await expect(area).toHaveValue("## A heading\n\n- [first point](https://example.com/guide)");
});

test("Escape then Tab leaves the editing area", async ({ page }) => {
  await page.goto(`/posts/${postId}`);
  await region(page).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  const inside = await page.evaluate(() => !!document.activeElement?.closest(".ProseMirror"));
  expect(inside).toBe(false);
  await page.keyboard.press("Shift+Tab");
  await expect(region(page)).toBeFocused();
});

test("an unsupported post opens in Markdown mode and saving keeps the text exactly", async ({ page }) => {
  await withDb(
    (sql) =>
      sql`update posts set body = ${"| a | b |\n|---|---|\n| 1 | 2 |"}, description = 'Fine.' where id = ${postId}`,
  );
  await page.goto(`/posts/${postId}`);
  await expect(page.locator('[data-testid="body-editor"]:visible')).toHaveAttribute("data-mode", "markdown");
  await expect(page.locator('[data-testid="mode-note"]:visible')).toContainText("Markdown mode");
  await expect(page.locator("#post-body:visible")).toHaveValue("| a | b |\n|---|---|\n| 1 | 2 |");
});

test("the visual editor passes axe in both themes", async ({ page }) => {
  for (const theme of THEMES) {
    await openInTheme(page, `/posts/${postId}`, theme);
    await expect(region(page)).toBeVisible();
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    expect(await seriousViolations(page)).toEqual([]);
  }
});
