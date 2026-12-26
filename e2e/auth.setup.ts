import { test as setup } from "@playwright/test";
import { withDb } from "./db";
import { setUpMockSite } from "./github";
import { resetSignInLimits, signInThroughUi } from "./signin-helpers";

export const AUTH_FILE = "e2e/.auth/owner.json";

setup("the Owner signs in once for the other specs", async ({ page }) => {
  await withDb(setUpMockSite);
  await resetSignInLimits();
  await signInThroughUi(page);
  await page.context().storageState({ path: AUTH_FILE });
});
