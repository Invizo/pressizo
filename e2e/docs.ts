import { expect, type Page } from "@playwright/test";
import { withDb } from "./db";

/** What the specs for docs share. */

export const cleanDocs = () =>
  withDb(async (sql) => {
    await sql`delete from ideas`;
    await sql`delete from docs`;
    await sql`delete from doc_templates`;
    await sql`delete from notifications`;
  });

export const title = (page: Page) => page.getByLabel("Title", { exact: true });
export const text = (page: Page) => page.getByRole("textbox", { name: "Text of the doc" });
/** One line of the text. A caret of somebody else can stand in it. */
export const line = (page: Page, words: string) => text(page).locator("p", { hasText: words }).first();
export const docMenu = async (page: Page, item: string) => {
  await page.getByRole("button", { name: "More for this doc" }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};

/** The kind and the words of each block at the top of the doc. */
export const blocks = (page: Page) =>
  text(page).evaluate((root) =>
    [...root.children].map((block) => {
      const copy = block.cloneNode(true) as HTMLElement;
      for (const extra of copy.querySelectorAll(".doc-caret, .doc-comments, label, button")) extra.remove();
      return `${copy.tagName.toLowerCase()}: ${copy.textContent?.trim() ?? ""}`;
    }),
  );

export async function newDoc(page: Page, name: string): Promise<string> {
  await page.goto("/docs");
  await page.waitForLoadState("networkidle");
  // Without any doc the page itself offers the first one; later the list of docs does.
  await page
    .getByRole("button", { name: /^(Empty|New) doc$/ })
    .last()
    .click();
  await page.waitForURL(/\/docs\/[0-9a-f-]{36}$/);
  await expect(text(page)).toBeVisible();
  await expect(title(page)).toBeFocused();
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
  await expect(text(page)).toBeFocused();
  return page.url().split("/").at(-1)!;
}

export async function openDoc(page: Page, id: string): Promise<void> {
  await page.goto(`/docs/${id}`);
  await expect(text(page)).toBeVisible();
}

export const saved = (page: Page) =>
  expect(page.locator(".doc-page header").getByText("Saved", { exact: true })).toBeVisible();

/** Macs have no End key in a text field. */
export const toLineEnd = (page: Page) =>
  page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
