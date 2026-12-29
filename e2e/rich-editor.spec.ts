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

test("a link gets its options with the keyboard, keeps them after a reload and loses one again", async ({
  page,
}) => {
  await page.goto(`/posts/${postId}`);
  await region(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Alt+F10");
  const toolbar = page.getByRole("toolbar", { name: "Formatting" });
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  await expect(toolbar.getByRole("button", { name: "Link" })).toBeFocused();
  await page.keyboard.press("Enter");
  const address = page.getByLabel("Link address");
  await expect(address).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("https://example.com/shop?a=1&b=2");
  const option = (name: string) => page.getByRole("checkbox", { name, exact: true });
  for (const name of ["Open in a new tab", "Sponsored"]) {
    for (let i = 0; i < 8; i++) {
      if (await option(name).evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(option(name)).toBeFocused();
    await page.keyboard.press("Space");
  }
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-testid="autosave-status"]:visible')).toContainText("Draft saved", {
    timeout: 10_000,
  });

  await page.reload();
  await expect(page.locator('[data-testid="body-editor"]:visible')).toHaveAttribute("data-mode", "visual");
  await region(page).locator("a").dblclick();
  await toolbar.getByRole("button", { name: "Link" }).click();
  await expect(option("Open in a new tab")).toBeChecked();
  await expect(option("Sponsored")).toBeChecked();
  await expect(option("Nofollow")).not.toBeChecked();
  await option("Open in a new tab").uncheck();
  await page.getByRole("button", { name: "Apply link" }).click();
  const area = await markdown(page);
  await expect(area).toHaveValue(
    '<a href="https://example.com/shop?a=1&amp;b=2" rel="sponsored">Saved text</a>',
  );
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
      sql`update posts set body = ${"Before\n\n---\n\nAfter"}, description = 'Fine.' where id = ${postId}`,
  );
  await page.goto(`/posts/${postId}`);
  await expect(page.locator('[data-testid="body-editor"]:visible')).toHaveAttribute("data-mode", "markdown");
  await expect(page.locator('[data-testid="mode-note"]:visible')).toContainText("Markdown mode");
  await expect(page.locator("#post-body:visible")).toHaveValue("Before\n\n---\n\nAfter");
});

test("a table is inserted, filled and changed with the keyboard, and saved as Markdown", async ({ page }) => {
  await page.goto(`/posts/${postId}`);
  await region(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Prices");
  const toolbar = page.getByRole("toolbar", { name: "Formatting" });
  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("End");
  await expect(toolbar.getByRole("button", { name: "Insert table" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(region(page)).toBeFocused();
  await page.keyboard.type("Plan");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Seats");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Small");
  await page.keyboard.press("Tab");
  await page.keyboard.type("5");

  // Inside a table the same button opens the menu for it.
  await page.keyboard.press("Alt+F10");
  const edit = toolbar.getByRole("button", { name: "Edit table" });
  await expect(edit).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Add row below" })).toBeFocused();
  for (const name of ["Add column left", "Add column right", "Delete row"]) {
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name })).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await expect(region(page).locator("tr")).toHaveCount(2);
  await expect(region(page)).toBeFocused();

  // Escape closes the menu and changes nothing.
  await edit.click();
  await expect(page.getByRole("menuitem", { name: "Delete table" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(edit).toBeFocused();
  await expect(region(page).locator("tr")).toHaveCount(2);

  await expect(await markdown(page)).toHaveValue("Prices\n\n| Plan | Seats |\n| --- | --- |\n|  |  |");
});

test("a stored table opens in the visual editor, passes axe in both themes and does not widen the page", async ({
  page,
}) => {
  const body =
    "Before\n\n| Plan | Seats | Price | Support |\n|---|--:|---|---|\n| Small | 5 | Free | |\n\nAfter";
  await withDb((sql) => sql`update posts set body = ${body} where id = ${postId}`);
  for (const theme of THEMES) {
    await openInTheme(page, `/posts/${postId}`, theme);
    await expect(page.locator('[data-testid="body-editor"]:visible')).toHaveAttribute("data-mode", "visual");
    await region(page).getByText("Small").click();
    await expect(page.getByRole("button", { name: "Edit table" })).toBeVisible();
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    expect(await seriousViolations(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(
      0,
    );
    if (process.env.TABLE_SHOTS)
      await page.screenshot({
        path: `${process.env.TABLE_SHOTS}/table-${theme}-${page.viewportSize()!.width}.png`,
      });
  }
  await expect(await markdown(page)).toHaveValue(body);
});

test("the link panel with its options passes axe in both themes and does not widen the page", async ({
  page,
}) => {
  const body =
    'Read <a href="https://example.com/shop" target="_blank" rel="noopener sponsored">the offer</a> today.';
  await withDb((sql) => sql`update posts set body = ${body} where id = ${postId}`);
  for (const theme of THEMES) {
    await openInTheme(page, `/posts/${postId}`, theme);
    await expect(page.locator('[data-testid="body-editor"]:visible')).toHaveAttribute("data-mode", "visual");
    await region(page).locator("a").dblclick();
    await page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Link" }).click();
    await expect(page.getByLabel("Link address")).toBeFocused();
    await expect(page.getByRole("checkbox", { name: "Sponsored" })).toBeChecked();
    expect(await seriousViolations(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(
      0,
    );
    if (page.viewportSize()!.width < 600)
      for (const label of await page.locator("label:has(input[type=checkbox]):visible").all())
        expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    if (process.env.LINK_SHOTS)
      await page.screenshot({
        path: `${process.env.LINK_SHOTS}/link-${theme}-${page.viewportSize()!.width}.png`,
      });
  }
  await expect(await markdown(page)).toHaveValue(body);
});

test("the visual editor passes axe in both themes", async ({ page }) => {
  for (const theme of THEMES) {
    await openInTheme(page, `/posts/${postId}`, theme);
    await expect(region(page)).toBeVisible();
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    expect(await seriousViolations(page)).toEqual([]);
  }
});
