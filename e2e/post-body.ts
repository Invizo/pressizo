import type { Page } from "@playwright/test";

/**
 * Post bodies open in the visual editor when the text survives a round trip. Specs that type Markdown
 * switch to Markdown mode first (the textarea with id post-body). Safe to call when it is already open.
 */
export async function markdownMode(page: Page) {
  const area = page.locator("#post-body:visible");
  if (await area.count()) return;
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  await area.waitFor();
}

/** Opens the search fields below the text (SEO title, permalink, description) when they are folded away. */
export async function openSnippet(page: Page) {
  const summary = page.locator('[data-testid="seo"]:visible').getByText("Edit snippet");
  await summary.waitFor();
  if (!(await page.locator("#post-slug:visible").count())) await summary.click();
}
