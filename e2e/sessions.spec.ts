import { expect, test, type Browser, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { resetSignInLimits, signInThroughUi } from "./signin-helpers";

test.beforeEach(async () => {
  await resetSignInLimits();
});

/** A second browser: a fresh context with its own cookies, signed in as the Owner through the real screens. */
async function otherBrowser(browser: Browser, baseURL: string | undefined): Promise<Page> {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await signInThroughUi(page);
  return page;
}

test("Your sessions shows this browser and can sign out all the others at once", async ({
  page,
  browser,
  baseURL,
}) => {
  const other = await otherBrowser(browser, baseURL);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Your sessions" })).toBeVisible();
  await expect(page.getByText("This browser", { exact: true })).toHaveCount(1);

  await page.getByRole("button", { name: "Sign out of all other sessions" }).click();
  await expect(page.getByText(/other sessions? signed out\./).first()).toBeVisible();
  await expect(page.getByText("No other browser is signed in as you.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out of all other sessions" })).toHaveCount(0);

  // The other browser is sent to sign-in on its next request.
  await other.goto("/posts");
  await expect(other).toHaveURL(/\/sign-in$/);
  // This browser still works.
  await page.goto("/posts");
  await expect(page.locator("h1:visible")).toHaveText("Posts");
  await other.context().close();
});

test("signing out one other session ends only that session", async ({ page, browser, baseURL }) => {
  await page.goto("/settings");
  const clearOthers = page.getByRole("button", { name: "Sign out of all other sessions" });
  if (await clearOthers.count()) {
    await clearOthers.click();
    await expect(page.getByText("No other browser is signed in as you.")).toBeVisible();
  }
  const other = await otherBrowser(browser, baseURL);
  await page.reload();
  const rows = page.locator("section[aria-labelledby=sessions] li");
  await expect(rows).toHaveCount(2);
  await rows
    .filter({ hasNotText: "This browser" })
    .getByRole("button", { name: /^Sign out/ })
    .click();
  await expect(page.getByText("That session is signed out.").first()).toBeVisible();
  await expect(rows).toHaveCount(1);

  await other.goto("/posts");
  await expect(other).toHaveURL(/\/sign-in$/);
  await other.context().close();
});

test("signing out this browser returns to sign-in and the page is closed afterwards", async ({
  browser,
  baseURL,
}) => {
  const mine = await otherBrowser(browser, baseURL);
  await mine.goto("/settings");
  await mine.getByRole("button", { name: /^Sign out .*\(this browser\)$/ }).click();
  await expect(mine).toHaveURL(/\/sign-in$/);
  await mine.goto("/settings");
  await expect(mine).toHaveURL(/\/sign-in$/);
  await mine.context().close();
});

test("a forged cross-origin sign-out is refused and the session survives", async ({ page, baseURL }) => {
  const res = await page.request.post(`${baseURL}/api/account/sessions/revoke-others`, {
    headers: { origin: "https://evil.example.net" },
  });
  expect(res.status()).toBe(403);
  await page.goto("/posts");
  await expect(page.locator("h1")).toHaveText("Posts");
});

for (const theme of THEMES) {
  test(`Settings has no serious accessibility issues with several sessions (${theme})`, async ({
    page,
    browser,
    baseURL,
  }) => {
    const other = await otherBrowser(browser, baseURL);
    await openInTheme(page, "/settings", theme);
    await expect(page.locator("section[aria-labelledby=sessions] li").nth(1)).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await other.context().close();
  });
}
