import { expect, test, type Page } from "@playwright/test";
import { smallPng } from "../packages/core/src/media/testing";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { siteHost } from "../packages/core/src/site/profile";
import { REGISTRY_SITE } from "../packages/core/src/testing/site";
import { withDb } from "./db";
import { markdownMode, openSnippet } from "./post-body";

const PNG = await smallPng();
let postId = "";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from posts where app_slug = 'editorapp'`;
    await sql`delete from media where file_name in ('chart.png', 'cover.png', 'shelves.png')`;
    await sql`delete from apps where slug = 'editorapp'`;
  });
}

test.beforeEach(async () => {
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled) values ('editorapp', 'Editor App', true)`;
    const [row] = await sql`insert into posts (app_slug, slug, title, date, body, status, author_name)
      values ('editorapp', 'first', 'First post', '2027-01-05', 'Saved text', 'hidden', 'Ana') returning id`;
    postId = row!.id as string;
  });
});
test.afterAll(clean);

const narrow = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024;
const body = (page: Page) => page.locator("#post-body:visible");
const status = (page: Page) => page.locator('[data-testid="autosave-status"]:visible');

test("typing is autosaved and a reload brings it back with the time it was saved", async ({ page }) => {
  // Saved to GitHub before, so the autosave must leave the saved version alone.
  await withDb((sql) => sql`update posts set file_sha = 'on-github' where id = ${postId}`);
  await page.goto(`/posts/${postId}`);
  await markdownMode(page);
  await expect(body(page)).toHaveValue("Saved text");
  await expect(status(page)).toHaveText("Saved to GitHub");
  await body(page).fill("Typed for a minute, one two three four");
  await expect(status(page)).toHaveText("Changes not saved yet");
  await expect(status(page)).toContainText("Draft saved", { timeout: 10_000 });
  await page.locator("#post-title").fill("Renamed in the editor");
  await expect(status(page)).toContainText("Draft saved", { timeout: 10_000 });
  await page.reload();
  await markdownMode(page);
  await expect(body(page)).toHaveValue("Typed for a minute, one two three four");
  await expect(page.locator("#post-title").first()).toHaveValue("Renamed in the editor");
  await expect(status(page)).toContainText("Restored the draft you left at");
  const [row] = await withDb((sql) => sql`select title, body from posts where id = ${postId}`);
  expect(row).toMatchObject({ title: "First post", body: "Saved text" });
});

test("a long post is saved whole, also what was typed right before leaving", async ({ page }) => {
  const long = `${'A "long" sentence. '.repeat(21)}\n\n`.repeat(160);
  await page.goto(`/posts/${postId}`);
  await markdownMode(page);
  await body(page).fill(`${long}The end.`);
  await expect(status(page)).toContainText("Draft saved", { timeout: 10_000 });
  await page.reload();
  await markdownMode(page);
  await expect(body(page)).toHaveValue(`${long}The end.`);

  const stored = async () => {
    const [row] = await withDb((sql) => sql`select draft_body from posts where id = ${postId}`);
    return (row!.draft_body as string).slice(-11);
  };
  // Above 64 KB no request outlives the page, so the browser asks and the text is stored meanwhile.
  const asked: string[] = [];
  page.on("dialog", async (dialog) => {
    asked.push(dialog.type());
    await expect.poll(stored).toBe("Typed last.");
    await dialog.accept();
  });
  await body(page).fill(`${long}${long}Typed last`);
  await body(page).press("End");
  await page.keyboard.type(".");
  await page.goto("/posts");
  expect(asked).toEqual(["beforeunload"]);
  expect(await stored()).toBe("Typed last.");

  // A link inside the Studio keeps the page, so nobody is asked.
  await page.goto(`/posts/${postId}`);
  await markdownMode(page);
  await body(page).fill(`${long}${long}More to it.`);
  if (narrow(page)) await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("link", { name: "Calendar", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar/);
  await expect.poll(stored).toBe("More to it.");
  expect(asked).toHaveLength(1);
});

test("toolbar, preview, word count and reading time follow the text", async ({ page }) => {
  await page.goto(`/posts/${postId}`);
  await markdownMode(page);
  await body(page).fill("");
  await body(page).fill("hello big world");
  await body(page).selectText();
  await page.getByRole("button", { name: "Bold" }).click();
  await expect(body(page)).toHaveValue("**hello big world**");
  await body(page).press("ControlOrMeta+a");
  await page.getByRole("button", { name: "Bulleted list" }).click();
  await expect(body(page)).toHaveValue("- **hello big world**");
  await expect(page.locator('[data-testid="word-count"]:visible')).toHaveText("4 words");
  await expect(page.locator('[data-testid="reading-time"]:visible')).toHaveText("1 min read");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const preview = page.locator('[data-testid="preview"]:visible');
  await expect(preview.locator("li strong")).toHaveText("hello big world");
  await page.getByRole("button", { name: "Write", exact: true }).click();
  await body(page).fill("<script>alert(1)</script> text");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(preview).toContainText("<script>");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("an image is uploaded, described and inserted, and the preview shows it", async ({ page }) => {
  await page.goto(`/posts/${postId}`);
  await markdownMode(page);
  await body(page).fill("Intro");
  await body(page).click();
  await page.getByRole("button", { name: "Insert image" }).first().click();
  await page
    .locator("#post-image-upload")
    .setInputFiles({ name: "chart.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("button", { name: /chart\.png/ })).toBeVisible();
  await page.locator("#post-image-alt").fill("A chart of stock levels");
  await page.getByRole("button", { name: "Insert image" }).last().click();
  await expect(body(page)).toHaveValue(
    /Intro\n\n!\[A chart of stock levels\]\(\/blog\/editorapp\/chart-[0-9a-f]{8}\.png\)/,
  );
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.locator('[data-testid="preview"]:visible img')).toHaveAttribute(
    "alt",
    "A chart of stock levels",
  );
});

test("the editor passes axe and has no overflow in both themes", async ({ page }) => {
  for (const theme of THEMES) {
    await openInTheme(page, `/posts/${postId}`, theme);
    await expect(page.locator("h1:visible")).toHaveText("First post");
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    expect(await seriousViolations(page)).toEqual([]);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

const problems = (page: Page) => page.locator('[data-testid="problems"]:visible');
const saveButton = (page: Page) => page.getByRole("button", { name: "Save to GitHub" });

test("a 171 character description shows 171 / 160 and blocks saving with the reason", async ({ page }) => {
  await withDb((sql) => sql`update posts set description = 'Fine.' where id = ${postId}`);
  await page.goto(`/posts/${postId}`);
  await expect(page.locator('[data-testid="problems-none"]:visible')).toBeVisible();
  await expect(saveButton(page)).toBeEnabled();
  await openSnippet(page);
  await page.locator("#post-description:visible").fill("x".repeat(171));
  await expect(page.locator('[data-testid="description-counter"]:visible')).toHaveText("171 / 160");
  await saveButton(page).click();
  await expect(problems(page)).toContainText(
    "The description is 171 characters. The site allows at most 160.",
  );
  await expect(saveButton(page)).toBeDisabled();
  await page.locator("#post-description:visible").fill("x".repeat(160));
  await expect(page.locator('[data-testid="description-counter"]:visible')).toHaveText("160 / 160");
  await expect(saveButton(page)).toBeEnabled();
});

test("an image without a description is named, and a duplicate slug gets a free suggestion", async ({
  page,
}) => {
  await withDb(async (sql) => {
    await sql`update posts set description = 'Fine.' where id = ${postId}`;
    await sql`insert into posts (app_slug, slug, title, date) values ('editorapp', 'taken', 'Taken', '2027-01-01')`;
  });
  await page.goto(`/posts/${postId}`);
  await markdownMode(page);
  await body(page).fill("Text\n\n![](/blog/editorapp/chart-1a2b3c4d.png)");
  await expect(problems(page)).toHaveCount(0);
  await saveButton(page).click();
  await expect(problems(page)).toContainText("chart-1a2b3c4d.png");
  await expect(problems(page)).toContainText("has no description");
  await expect(saveButton(page)).toBeDisabled();
  await body(page).fill("Text");
  await openSnippet(page);
  await page.locator("#post-slug").fill("taken");
  await expect(problems(page)).toContainText('"taken-2" is free', { timeout: 10_000 });
  await page.getByRole("button", { name: 'Use "taken-2"' }).click();
  await expect(page.locator("#post-slug")).toHaveValue("taken-2");
  await expect(page.locator('[data-testid="problems-none"]:visible')).toBeVisible({ timeout: 10_000 });
});

test("a cover is chosen from the library, needs a description, and an oversized image is refused", async ({
  page,
}) => {
  await page.goto(`/posts/${postId}`);
  await page.getByRole("button", { name: "Choose cover" }).click();
  await page
    .locator("#post-image-upload")
    .setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("button", { name: /cover\.png/ })).toBeVisible();
  await page.locator("#post-image-alt").fill("A grid of products");
  await page.getByRole("button", { name: "Use as cover" }).click();
  await expect(page.locator('[data-testid="cover-address"]')).toHaveText(
    /\/blog\/editorapp\/cover-[0-9a-f]{8}\.png/,
  );
  await expect(page.locator("#post-cover-alt")).toHaveValue("A grid of products");
  await page.locator("#post-cover-alt").fill("");
  await saveButton(page).click();
  await expect(problems(page)).toContainText("The cover image");
  await page.locator("#post-cover-alt").fill("A grid of products");
  await withDb(
    (sql) => sql`update media set size_bytes = 2000000, description = '' where file_name = 'cover.png'`,
  );
  await page.locator("#post-title").fill("First post again");
  await expect(problems(page)).toContainText("1 MB or less", { timeout: 10_000 });
  await expect(problems(page)).toContainText("no description");
});

test("a file uploaded on the Files page becomes the cover from the right column, and the post can be saved", async ({
  page,
}) => {
  await withDb((sql) => sql`update posts set description = 'Fine.' where id = ${postId}`);
  await page.goto("/files");
  await page.getByRole("button", { name: "Upload files" }).click();
  await page
    .locator("#upload-files")
    .setInputFiles({ name: "shelves.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.goto(`/posts/${postId}`);
  await page.getByRole("button", { name: "Choose cover" }).click();
  await page.getByRole("button", { name: /shelves\.png/ }).click();
  await page.locator("#post-image-alt").fill("Shelves in a shop");
  await page.getByRole("button", { name: "Use as cover" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const picture = page.getByTestId("cover-picture");
  await expect(picture).toHaveAttribute("alt", "Shelves in a shop");
  await picture.scrollIntoViewIfNeeded();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(status(page)).toContainText("Draft saved", { timeout: 10_000 });
  // The library had no description. The site needs one, so the text written here went there too.
  await expect(page.locator('[data-testid="problems-none"]:visible')).toBeVisible();
  expect(
    await withDb((sql) => sql`select app_slug, description from media where file_name = 'shelves.png'`),
  ).toEqual([{ app_slug: null, description: "Shelves in a shop" }]);
  expect(await seriousViolations(page)).toEqual([]);

  await page.getByRole("button", { name: "Remove cover" }).click();
  await expect(picture).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Post settings" }).getByText("No cover image")).toBeVisible();
});

test("the search preview follows edits, is cut like a search page, and Studio-only fields are marked", async ({
  page,
}) => {
  await page.goto(`/posts/${postId}`);
  await openSnippet(page);
  const desc = page.locator('[data-testid="seo-preview-description"]:visible');
  await page.locator("#post-description:visible").fill("A short new description.");
  await expect(desc).toHaveText("A short new description.");
  await page.locator("#post-description:visible").fill("Long words keep going. ".repeat(20));
  const cut = (await desc.textContent()) ?? "";
  expect(cut.length).toBeLessThanOrEqual(160);
  expect(cut.endsWith("...")).toBe(true);
  await page.locator("#post-slug").fill("my-first-post");
  await expect(page.locator('[data-testid="seo-preview-address"]:visible')).toHaveText(
    `${siteHost(REGISTRY_SITE)} › editorapp › blog › my-first-post`,
  );
  await expect(page.locator('[data-testid="not-on-site"]:visible')).toHaveCount(0);
  await page.locator("#post-seo-title").fill("A search title");
  await expect(page.locator('[data-testid="seo-preview-title"]:visible')).toHaveText("A search title");
  await expect(page.locator('[data-testid="not-on-site"]:visible')).toContainText("not sent to the site yet");
  await expect(page.locator("#post-tags-help:visible")).toContainText("Tags are not sent to the site yet.");
  await page.getByRole("tab", { name: "Advanced" }).click();
  await expect(page.locator("#post-canonical-help")).toContainText("is not sent to the site yet.");
  await page.locator("#post-canonical").fill("example.com/x");
  // The first problem is the description, so its tab opens; the address is named in the list and at its field.
  await page.getByRole("tab", { name: "General" }).click();
  await page.locator("#post-description:visible").fill("Short again.");
  await saveButton(page).click();
  await expect(
    page.locator("#post-canonical-error:visible, [id$='canonical-error']:visible").first(),
  ).toContainText("canonical address");
  expect(await seriousViolations(page)).toEqual([]);
});

const EDITOR_WIDE = { width: 1440, height: 900 };
const EDITOR_PHONE = { width: 390, height: 844 };
const box = async (page: Page, selector: string) => {
  const found = await page.locator(`${selector}:visible`).boundingBox();
  expect(found, `${selector} is on the page`).not.toBeNull();
  return found!;
};

test("at 1440 by 900 the title and the text are in view with the settings to their right", async ({
  page,
}) => {
  test.skip(narrow(page), "the wide layout is checked in the desktop project");
  await page.setViewportSize(EDITOR_WIDE);
  await page.goto(`/posts/${postId}`);
  await markdownMode(page);
  const title = await box(page, "#post-title");
  const text = await box(page, "#post-body:visible");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(title.y).toBeGreaterThan(0);
  expect(title.y).toBeLessThan(text.y);
  expect(text.y + 120, "the first lines of the text are in view").toBeLessThan(EDITOR_WIDE.height);
  for (const setting of ["#post-date", "#post-tags"]) {
    const field = await box(page, setting);
    expect(field.x, `${setting} is right of the text`).toBeGreaterThanOrEqual(text.x + text.width);
  }
  const seo = await box(page, '[data-testid="seo"]');
  expect(seo.y, "the SEO box is below the text").toBeGreaterThanOrEqual(text.y + text.height);
  expect(Math.abs(seo.x - text.x), "and in its column").toBeLessThanOrEqual(1);
});

test("at 390 the settings follow the text without sideways scrolling", async ({ page }) => {
  await page.setViewportSize(EDITOR_PHONE);
  await page.goto(`/posts/${postId}`);
  await markdownMode(page);
  const title = await box(page, "#post-title");
  const text = await box(page, "#post-body:visible");
  expect(title.y).toBeLessThan(text.y);
  for (const setting of ["#post-slug", "#post-description", "#post-date"]) {
    const field = await box(page, setting);
    expect(field.y, `${setting} is below the text`).toBeGreaterThanOrEqual(text.y + text.height);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("the preview is one press away at any width and keeps the text", async ({ page }) => {
  await page.goto(`/posts/${postId}`);
  await markdownMode(page);
  await body(page).fill("Not saved yet **here**");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.locator('[data-testid="preview"]:visible strong')).toHaveText("here");
  await expect(body(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Write", exact: true }).click();
  await expect(body(page)).toHaveValue("Not saved yet **here**");
  await expect(page.locator('[data-testid="preview"]:visible')).toHaveCount(0);
});

test("Tab goes from the title to the text, the search fields and then the settings", async ({ page }) => {
  await page.goto(`/posts/${postId}`);
  await markdownMode(page);
  await page.locator("#post-title:visible").focus();
  const reached: string[] = [];
  for (let i = 0; i < 80 && !reached.includes("post-date"); i += 1) {
    await page.keyboard.press("Tab");
    reached.push(await page.evaluate(() => document.activeElement?.id ?? ""));
  }
  const order = ["post-body", "post-slug", "post-description", "post-date"].map((id) => reached.indexOf(id));
  expect(order, reached.join(" ")).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
});

test("the date field keeps the height of a single line beside a tall description", async ({ page }) => {
  await withDb((sql) => sql`update posts set description = ${"Tall text. ".repeat(14)} where id = ${postId}`);
  for (const width of narrow(page) ? [390] : [1440, 1100, 820]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/posts/${postId}`);
    await openSnippet(page);
    const date = await box(page, "#post-date");
    const slug = await box(page, "#post-slug");
    const description = await box(page, "#post-description");
    expect(description.height).toBeGreaterThan(slug.height * 1.5);
    expect(Math.abs(date.height - slug.height), `at ${width}`).toBeLessThanOrEqual(1);
  }
});

const fieldErrors = (page: Page) => page.locator('[id^="post-"][id$="-error"]:visible');

test("what is missing shows only after a try to save, not when a field is left", async ({ page }) => {
  await page.goto(`/posts/${postId}`);
  await page.locator("#post-description:visible").focus();
  await page.locator("#post-slug:visible").focus();
  await expect(problems(page)).toHaveCount(0);
  await expect(fieldErrors(page)).toHaveCount(0);
  await expect(saveButton(page)).toBeEnabled();
  await saveButton(page).click();
  await expect(problems(page)).toContainText("description");
  await expect(page.locator("#post-description-error:visible")).toBeVisible();
  await expect(fieldErrors(page)).toHaveCount(1);
  await expect(saveButton(page)).toBeDisabled();
});

test("pressing save with fields missing names each one, moves to the first and sends nothing", async ({
  page,
}) => {
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith(`/api/posts/${postId}/save`)) sent.push(r.url());
  });
  await page.goto(`/posts/${postId}`);
  await page.locator("#post-title:visible").fill("");
  await saveButton(page).focus();
  await expect(page.locator("#post-description-error:visible")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(page.locator("#post-title-error:visible")).toBeVisible();
  await expect(page.locator("#post-description-error:visible")).toBeVisible();
  await expect(page.locator("#post-title:visible")).toBeFocused();
  await page.locator("#post-title:visible").fill("A title again");
  await saveButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#post-description:visible")).toBeFocused();
  // The list of problems appears above the field and must not push it out of view.
  await expect(page.locator("#post-description:visible")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#post-description-error:visible")).toBeInViewport({ ratio: 1 });
  // Side by side, the two columns scroll and the page does not.
  if (!narrow(page))
    expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBe(0);
  expect(sent).toEqual([]);
});

test("the settings stand in their order, and a folded section stays folded until Save needs it", async ({
  page,
}) => {
  await page.goto(`/posts/${postId}`);
  const section = (id: string) => page.locator(`details[data-testid="${id}"]:visible`);
  await expect(section("cover")).toHaveAttribute("open", "");
  const order = await page
    .locator("details[data-testid]:visible:has(> summary h2)")
    .evaluateAll((all) => all.map((d) => d.getAttribute("data-testid")));
  expect(order.filter((id) => id !== "seo")).toEqual([
    "visibility",
    "review",
    "cover",
    "website",
    "history",
    "delete",
  ]);

  // By keyboard, as a mouse is not needed to fold.
  for (const id of ["cover", "website"]) {
    await section(id).locator("summary").first().press("Enter");
    await expect(section(id)).not.toHaveAttribute("open");
  }
  await page.reload();
  await expect(section("cover")).not.toHaveAttribute("open");
  await expect(section("website")).not.toHaveAttribute("open");
  await expect(section("visibility")).toHaveAttribute("open", "");
  expect(await seriousViolations(page)).toEqual([]);

  // Without a date the post cannot be saved, and the date stands in the folded section.
  await section("website").locator("summary").first().click();
  await page.locator("#post-date:visible").fill("");
  await section("website").locator("summary").first().click();
  await expect(section("website")).not.toHaveAttribute("open");
  await openSnippet(page);
  await page.locator("#post-description:visible").fill("What the first post is about.");
  await saveButton(page).click();
  await expect(section("website")).toHaveAttribute("open", "");
  await expect(page.locator("#post-date:visible")).toBeFocused();
});

test("the author is chosen under Status and is still there after a reload", async ({ page }) => {
  await page.goto(`/posts/${postId}`);
  const author = page.locator("#post-author:visible");
  await expect(author.locator("option:checked")).toHaveText("Ana");
  const name = await author.locator("option").nth(1).textContent();
  await author.selectOption({ index: 1 });
  await expect(page.getByText(`${name} is the author now.`)).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  await page.reload();
  await expect(author.locator("option:checked")).toHaveText(name!);
  await expect(author.locator("option", { hasText: "Ana" })).toHaveCount(0);
});
