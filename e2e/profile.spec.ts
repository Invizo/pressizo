import { expect, test } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";

/** A member's own profile on Settings. The change of address itself is covered by auth/profile.int.test.ts. */
const clean = () =>
  withDb(async (sql) => {
    await sql`delete from email_changes`;
    await sql`delete from rate_limit_counters where bucket like 'email-change-%'`;
    await sql`update members set name = '', bio = ''`;
  });
test.beforeEach(clean);
test.afterAll(clean);

test("a member saves their name and asks to change their address", async ({ page }) => {
  await page.goto("/settings");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Your name").fill("  Olive Owner ");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByText("Name saved.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Your name")).toHaveValue("Olive Owner");

  await page.getByLabel("New email address").fill("new@example.com");
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByText("If new@example.com can be used")).toBeVisible();
  await page.getByLabel("6-digit code").fill("12345");
  await page.getByRole("button", { name: "Change email address" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "6-digit code" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("New email address")).toBeVisible();
});

test("a member writes about themselves once, and an email address in it is refused", async ({ page }) => {
  await page.goto("/settings");
  await page.waitForLoadState("networkidle");
  const about = page.getByRole("textbox", { name: "About you" });
  await about.fill("Write to olive@example.com");
  await page.getByRole("button", { name: "Save text" }).click();
  await expect(page.getByText("Leave the email address out.")).toBeVisible();
  await about.fill("Olive runs the shop and writes about stock.");
  await page.getByRole("button", { name: "Save text" }).click();
  await expect(page.getByText("Text about you saved.", { exact: true })).toBeVisible();
  await page.screenshot({ path: `test-results/profile-bio-${page.viewportSize()!.width}.png` });
  await page.reload();
  await expect(about).toHaveValue("Olive runs the shop and writes about stock.");
});

for (const theme of THEMES) {
  test(`the profile forms have no serious accessibility problems and no sideways scroll (${theme})`, async ({
    page,
  }) => {
    await openInTheme(page, "/settings", theme);
    await page.waitForLoadState("networkidle");
    expect(await seriousViolations(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
