import { expect, test } from "@playwright/test";

test("studio responds", async ({ page }) => {
  const res = await page.goto("/");
  expect(res?.status()).toBeLessThan(500);
});
