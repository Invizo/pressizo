import { expect, test, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";

/** Runs against the second web app, whose environment names no time zone, as a new Studio's does. */
test.use({ timezoneId: "Asia/Dhaka" });
const forget = () => withDb((sql) => sql`delete from settings where key = 'workspace.time_zone'`);
test.beforeEach(forget);
test.afterAll(forget);

const banner = (page: Page) => page.getByText("Which time zone do you post in?");
const list = (page: Page) => page.getByLabel("Time zone", { exact: true });

test("an Owner takes the time zone of their device with one click", async ({ page }) => {
  await page.goto("/calendar");
  await expect(banner(page)).toBeVisible();
  await page.getByRole("button", { name: "Use this device's: Asia/Dhaka" }).click();
  await expect(banner(page)).toBeHidden();
  await expect(page.locator("#main").getByText("Times in Asia/Dhaka.")).toBeVisible();
});

test("the time zone is chosen and changed in Settings", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Choose another" }).click();
  await expect(page.getByRole("heading", { name: "Time zone of the Studio" })).toBeInViewport();
  await expect(page.getByRole("button", { name: "Save time zone" })).toBeDisabled();
  await list(page).selectOption("Europe/Berlin");
  await page.getByRole("button", { name: "Save time zone" }).click();
  await expect(page.getByText("Time zone saved.").first()).toBeVisible();
  await expect(banner(page)).toBeHidden();
  await page.reload();
  await expect(list(page)).toHaveValue("Europe/Berlin");
  await page.goto("/calendar");
  await expect(page.locator("#main").getByText("Times in Europe/Berlin.")).toBeVisible();
});

for (const theme of THEMES)
  test(`Settings with the question has no serious accessibility problems (${theme})`, async ({ page }) => {
    await openInTheme(page, "/settings", theme);
    await expect(banner(page)).toBeVisible();
    await page.getByRole("heading", { name: "Time zone of the Studio" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/time-zone-${theme}-${page.viewportSize()!.width}.png` });
    expect(await seriousViolations(page)).toEqual([]);
    const wider = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wider).toBe(0);
  });
