import { expect, test } from "@playwright/test";
import { resetSignInLimits, signInThroughUi } from "./signin-helpers";

test("the theme choice is saved on the member and follows them to another browser", async ({
  page,
  browser,
  baseURL,
}) => {
  await resetSignInLimits();
  await page.goto("/");
  const choose = async (name: "Light" | "Dark" | "System") => {
    await page.getByRole("button", { name: /^Theme:/ }).click();
    await page.getByRole("menuitemradio", { name }).click();
  };
  try {
    await choose("Dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect
      .poll(
        async () => {
          const other = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
          const second = await other.newPage();
          await signInThroughUi(second);
          const theme = await second.locator("html").getAttribute("data-theme");
          await other.close();
          return theme;
        },
        { timeout: 15_000 },
      )
      .toBe("dark");
  } finally {
    await choose("System"); // leave the shared Owner as found for the other specs
    await resetSignInLimits();
  }
});
