import { expect, type Page } from "@playwright/test";

/** What the specs do with Compose. On a phone the text and the previews are two tabs of the same page. */

export const press = async (page: Page, name: string) => {
  await page.getByRole("button", { name, exact: true }).click();
};

export async function openTab(page: Page, tab: "Write" | "Previews") {
  const button = page.getByRole("group", { name: "Part of the page" }).getByRole("button", {
    name: tab === "Write" ? "Write" : /^Previews/,
  });
  if (await button.isVisible()) await button.click();
}

export const saved = (page: Page) =>
  expect(page.getByTestId("save-state")).toHaveText(/^Draft saved \d\d:\d\d$/);

/** Adds the link or the first comment, whose fields are there only when they are asked for. */
export async function add(page: Page, what: "Link" | "First comment", text: string) {
  await page.getByRole("button", { name: what, exact: true }).click();
  const field = page.getByRole("textbox", { name: what, exact: true });
  await expect(field).toBeFocused();
  await field.fill(text);
}

/** Opens the question when the post goes out. */
export async function openWhen(page: Page) {
  await page.getByTestId("when").click();
  return page.getByRole("dialog", { name: "When does it go out?" });
}

export async function chooseTime(page: Page, at: string) {
  const dialog = await openWhen(page);
  await dialog.getByRole("radio", { name: /^Pick a time/ }).check();
  await dialog.getByLabel(/^Send at/).fill(at);
  await dialog.getByRole("button", { name: "Done" }).click();
}

export async function chooseNow(page: Page) {
  const dialog = await openWhen(page);
  await dialog.getByRole("radio", { name: /^Now/ }).check();
  await dialog.getByRole("button", { name: "Done" }).click();
}
