import { expect, test } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { OWNER, clearMail, readCode, resetSignInLimits } from "./signin-helpers";

// These specs start signed out, on a 390 px phone, in each theme.
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });

test.beforeEach(async () => {
  await resetSignInLimits();
});

async function overflow(page: import("@playwright/test").Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

for (const theme of THEMES) {
  test.describe(`${theme} theme at 390 px`, () => {
    test("the Owner signs in end to end with no accessibility issues on either step", async ({
      page,
      context,
    }) => {
      await clearMail(OWNER);
      await openInTheme(page, "/sign-in", theme);
      await expect(page).toHaveTitle("Sign in | Pressizo");
      await expect(page.locator("h1")).toHaveText("Sign in");
      await expect(page.locator("html")).toHaveAttribute("lang", "en");
      expect(await seriousViolations(page), "email step").toEqual([]);
      expect(await overflow(page)).toBeLessThanOrEqual(0);

      await page.getByLabel("Email address").fill(OWNER);
      await page.getByRole("button", { name: "Email me a code" }).click();

      const code = page.getByLabel("6-digit code");
      await expect(code).toBeVisible();
      await expect(code).toBeFocused();
      await expect(code).toHaveAttribute("autocomplete", "one-time-code");
      await expect(code).toHaveAttribute("inputmode", "numeric");
      expect(await seriousViolations(page), "code step").toEqual([]);
      expect(await overflow(page)).toBeLessThanOrEqual(0);

      await code.fill(await readCode(OWNER));
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.waitForURL((url) => url.pathname === "/");
      await expect(page.locator("h1")).toHaveText("Home");
      await expect(page.getByRole("button", { name: `Account: ${OWNER}` })).toBeVisible();

      const cookie = (await context.cookies()).find((c) => c.name === "studio_session");
      expect(cookie?.httpOnly).toBe(true);
      expect(cookie?.sameSite).toBe("Lax");
    });

    test("a wrong code shows a readable error and stays accessible", async ({ page }) => {
      await clearMail(OWNER);
      await openInTheme(page, "/sign-in", theme);
      await page.getByLabel("Email address").fill(OWNER);
      await page.getByRole("button", { name: "Email me a code" }).click();
      const real = await readCode(OWNER);
      const wrong = real === "000000" ? "000001" : "000000";
      await page.getByLabel("6-digit code").fill(wrong);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page.locator("p[role=alert]")).toContainText("That code is not right");
      await expect(page.getByLabel("6-digit code")).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled();
      await page.waitForTimeout(400); // let the button's colour transition finish before axe samples it
      expect(await seriousViolations(page), "error state").toEqual([]);
      await expect(page).toHaveURL(/\/sign-in$/);
    });
  });
}

test("an address that is not a member sees the same code step and no mail is sent", async ({ page }) => {
  const stranger = "nobody@example.com";
  await clearMail(stranger);
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(stranger);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.getByLabel("6-digit code")).toBeVisible();
  await expect(page.getByTestId("code-intro")).toContainText(stranger);
  await new Promise((r) => setTimeout(r, 1000));
  const list = (await (
    await fetch(
      `${process.env.MAILPIT_URL ?? "http://127.0.0.1:8025"}/api/v1/search?query=${encodeURIComponent(`to:${stranger}`)}`,
    )
  ).json()) as { messages?: unknown[] };
  expect(list.messages ?? []).toHaveLength(0);
});

test("an invalid address is explained next to the field", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill("not-an-address");
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("valid email address");
  await expect(page.getByLabel("Email address")).toHaveAttribute("aria-invalid", "true");
});

test("a pasted code with spaces is cleaned and resend waits with a visible countdown", async ({ page }) => {
  await clearMail(OWNER);
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(OWNER);
  await page.getByRole("button", { name: "Email me a code" }).click();
  const code = page.getByLabel("6-digit code");
  await code.focus();
  await code.evaluate((el) => {
    const data = new DataTransfer();
    data.setData("text", " 123 456 ");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(code).toHaveValue("123456");

  const resend = page.getByRole("button", { name: /^Send a new code in \d+ s$/ });
  await expect(resend).toBeDisabled();
  await page.getByRole("button", { name: "Use a different address" }).click();
  await expect(page.getByLabel("Email address")).toBeVisible();
});

test("the sign-in page opened at another address links to the Studio's own one", async ({
  page,
  baseURL,
}) => {
  // The same Studio under a name it does not know, like an old bookmark: every request is answered by the real one.
  const other = "http://old-name.localhost:4999";
  await page.route(`${other}/**`, async (route) => {
    const { pathname, search } = new URL(route.request().url());
    await route.fulfill({ response: await route.fetch({ url: `${baseURL}${pathname}${search}` }) });
  });
  await page.goto(`${other}/sign-in?next=%2Fposts`);
  const link = page.getByRole("link", { name: `Sign in at ${new URL(baseURL!).host}` });
  await expect(link).toBeVisible();
  await expect(page.getByLabel("Email address")).toHaveCount(0);
  for (const theme of THEMES) {
    await openInTheme(page, page.url(), theme);
    await expect(link).toBeVisible();
    expect(await seriousViolations(page), theme).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  }
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${baseURL}/sign-in?next=%2Fposts`);
  await expect(page.getByLabel("Email address")).toBeVisible();
});

test("a signed-out visit to a Studio page goes to sign-in", async ({ page }) => {
  await page.goto("/posts");
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.locator("h1")).toHaveText("Sign in");
});

test("a signed-in Owner who opens sign-in goes to Home", async ({ page }) => {
  await clearMail(OWNER);
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(OWNER);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.getByLabel("6-digit code").fill(await readCode(OWNER));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.goto("/sign-in");
  await expect(page).toHaveURL(/\/$/);
});
