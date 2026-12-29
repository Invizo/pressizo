import { expect, test, type Page } from "@playwright/test";
import { openInTheme, seriousViolations, THEMES } from "./axe";
import { withDb } from "./db";
import { blocks, cleanDocs, docMenu, line, newDoc, openDoc, saved, text, title } from "./docs";

// Task 2.7 and 2.8: writing in a doc with the keyboard, the mouse and the bar on a phone.

async function clean() {
  await cleanDocs();
  await withDb(async (sql) => {
    await sql`delete from posts where app_slug like 'e2e-%'`;
    await sql`delete from apps where slug like 'e2e-%'`;
  });
}
test.beforeEach(clean);
test.afterAll(clean);

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 761;
const dialog = (page: Page) => page.getByRole("dialog");

test("signs make blocks, the list adds some, and everything is there after a reload", async ({ page }) => {
  await newDoc(page, "Launch plan");
  await page.keyboard.type("# What we do");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Plain words with **bold** ones");
  await page.keyboard.press("Enter");
  await page.keyboard.type("[] Book the room");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Send the invite");
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/no");
  await expect(page.getByRole("option", { name: /^Note/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Ask first");
  await saved(page);

  const check = async () => {
    await expect(title(page)).toHaveValue("Launch plan");
    expect((await blocks(page)).slice(0, 2)).toEqual(["h2: What we do", "p: Plain words with bold ones"]);
    await expect(text(page).locator("strong")).toHaveText("bold");
    const todos = text(page).getByRole("checkbox");
    await expect(todos).toHaveCount(2);
    await expect(todos.nth(0)).not.toBeChecked();
    await expect(todos.nth(1)).toBeChecked();
    await expect(text(page)).toContainText("Ask first");
  };
  await check();
  await page.reload();
  await check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("a title stays when an answer from before it was typed comes late", async ({ page }) => {
  await page.route("**/api/marketing/docs/*/steps?*", async (route) => {
    const answer = await route.fetch();
    await new Promise((done) => setTimeout(done, 1_500));
    await route.fulfill({ response: answer });
  });
  const late = page.waitForResponse((r) => r.url().includes("/steps?"));
  await newDoc(page, "Opening hours");
  await late;
  await page.waitForTimeout(200);
  await expect(title(page)).toHaveValue("Opening hours");
});

test("a block is turned, moved, copied and deleted without a mouse", async ({ page }) => {
  test.skip(isPhone(page), "a phone has the bar above the keyboard");
  await newDoc(page, "Keys");
  await page.keyboard.type("First");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second");
  await page.keyboard.press("Alt+Shift+ArrowUp");
  expect(await blocks(page)).toEqual(["p: Second", "p: First"]);
  await page.keyboard.press("ControlOrMeta+/");
  await expect(page.getByRole("menuitem", { name: "Turn into" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("menuitem", { name: "Quote" }).press("Enter");
  await expect(text(page)).toBeFocused();
  await expect.poll(async () => (await blocks(page))[0]).toBe("blockquote: Second");
  const seconds = async () => (await blocks(page)).filter((b) => b.includes("Second")).length;
  await page.keyboard.press("ControlOrMeta+Shift+d");
  await expect.poll(seconds).toBe(2);
  await page.keyboard.press("ControlOrMeta+/");
  await page.getByRole("menuitem", { name: "Delete" }).press("Enter");
  await expect.poll(seconds).toBe(1);
  // Out of the text with the keyboard alone. The menu gives the focus back a moment after it is gone.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(text(page)).not.toBeFocused({ timeout: 200 });
  }).toPass();
});

test("a block is dragged to another place", async ({ page }) => {
  test.skip(isPhone(page), "a phone moves blocks with the bar");
  await newDoc(page, "Drag");
  for (const word of ["One", "Two", "Three"]) {
    await page.keyboard.type(word);
    await page.keyboard.press("Enter");
  }
  await line(page, "One").hover();
  const handle = (await page.getByRole("button", { name: "Menu of this block" }).boundingBox())!;
  const target = (await line(page, "Three").boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 40, target.y + 4, { steps: 5 });
  await page.mouse.move(target.x + 40, target.y + target.height - 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await blocks(page)).slice(0, 3)).toEqual(["p: Two", "p: Three", "p: One"]);
});

test("on a phone the bar does what the menu does", async ({ page }) => {
  test.skip(!isPhone(page), "the bar is there for touch");
  await newDoc(page, "On the way");
  await page.keyboard.type("First");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second");
  const bar = page.getByRole("toolbar", { name: "Write" });
  await expect(bar).toBeVisible();
  for (const button of await bar.getByRole("button").all()) {
    const box = (await button.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  await bar.getByRole("button", { name: "Turn into" }).tap();
  await dialog(page).getByRole("button", { name: "Quote" }).tap();
  await expect.poll(() => blocks(page)).toEqual(["p: First", "blockquote: Second"]);
  await bar.getByRole("button", { name: "Move up" }).tap();
  await expect.poll(() => blocks(page)).toEqual(["blockquote: Second", "p: First"]);
  await bar.getByRole("button", { name: "Add" }).tap();
  await page.getByRole("option", { name: /^Line/ }).tap();
  await expect(text(page).locator("hr")).toHaveCount(1);
});

test("an idea of the content plan gets a brief, and each leads to the other", async ({ page }) => {
  const [idea] = await withDb(
    (sql) => sql`insert into ideas (text) values ('Which tyres for winter') returning id`,
  );
  await page.goto(`/plan?idea=${idea!.id}`);
  await dialog(page).getByRole("button", { name: "Write a brief" }).click();
  await page.waitForURL(/\/docs\/[0-9a-f-]{36}$/);
  await expect(title(page)).toHaveValue("Brief: Which tyres for winter");
  await expect(text(page)).toContainText("Who reads it");
  await page.getByRole("link", { name: "Which tyres for winter", exact: true }).click();
  await expect(dialog(page).getByRole("link", { name: "Open the brief" })).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Write a brief" })).toHaveCount(0);
});

test("a blog draft is made from a doc, and says first what a post cannot hold", async ({ page }) => {
  await withDb(
    (sql) =>
      sql`insert into apps (slug, name, blog_enabled, social_enabled, in_site) values ('e2e-gridora', 'Gridora', true, true, true)`,
  );
  await newDoc(page, "Ten shelves");
  await page.keyboard.type("Count them twice.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("[] Measure");
  await saved(page);
  await docMenu(page, "Make a blog draft from it…");
  await expect(dialog(page)).toContainText("To-dos become a list.");
  await dialog(page).getByRole("button", { name: "Make draft" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect
    .poll(() =>
      withDb(async (sql) => {
        const [post] = await sql`select title, status, body from posts where app_slug = 'e2e-gridora'`;
        return post && { title: post.title, status: post.status, body: String(post.body) };
      }),
    )
    .toMatchObject({ title: "Ten shelves", status: "hidden", body: expect.stringContaining("- Measure") });
});

test("a private doc becomes a template only after it says who can read it then", async ({ page }) => {
  await newDoc(page, "Weekly call");
  await page.keyboard.type("What changed");
  await saved(page);
  await docMenu(page, "Only for me");
  await expect(page.getByText("Only you see this doc", { exact: true })).toBeVisible();
  await docMenu(page, "Keep as a template…");
  await expect(dialog(page)).toContainText("everybody who works with docs can read the template");
  await dialog(page).getByRole("button", { name: "Keep template for the team" }).click();
  await expect(page.getByText('Kept as the template "Weekly call"').first()).toBeVisible();

  await page.goto("/docs");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /^Weekly call/ }).click();
  await page.waitForURL(/\/docs\/[0-9a-f-]{36}$/);
  await expect(text(page)).toContainText("What changed");
  await expect(page.getByText("Only you see this doc", { exact: true })).toHaveCount(0);
});

test("a deleted doc comes back, and a doc is found from every page", async ({ page }) => {
  const id = await newDoc(page, "Opening hours");
  await page.keyboard.type("Closed on Sundays");
  await saved(page);
  await docMenu(page, "Delete");
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(page.getByText("Opening hours is back").first()).toBeVisible();
  await openDoc(page, id);
  await expect(text(page)).toContainText("Closed on Sundays");

  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("sundays");
  await dialog(page)
    .getByRole("option", { name: /Opening hours/ })
    .click();
  await page.waitForURL(`**/docs/${id}`);
});

for (const theme of THEMES)
  test(`an open doc has no serious accessibility problem, ${theme}`, async ({ page }) => {
    const id = await newDoc(page, "Everything");
    await page.keyboard.type("# Heading");
    await page.keyboard.press("Enter");
    await page.keyboard.type("[] A to-do");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("> A quote");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/text table");
    await expect(page.getByRole("option", { name: /^Text table/ })).toBeVisible();
    await page.keyboard.press("Enter");
    await page.keyboard.type("A cell");
    await saved(page);
    await openInTheme(page, `/docs/${id}`, theme);
    await expect(text(page)).toContainText("A cell");
    expect(await seriousViolations(page)).toEqual([]);
    await page.getByRole("button", { name: "Comments", exact: true }).click();
    await expect(dialog(page)).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
