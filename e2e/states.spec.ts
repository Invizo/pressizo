import { expect, test } from "@playwright/test";

test.skip(process.env.COMPONENT_GALLERY !== "1", "needs the states gallery (COMPONENT_GALLERY=1)");

test("each state renders and Try again shows a success message", async ({ page }) => {
  await page.goto("/states");
  await expect(page.getByRole("status").filter({ hasText: "Loading posts" })).toBeVisible();

  await page.getByRole("button", { name: "Empty" }).click();
  await expect(page.getByRole("heading", { name: "No posts yet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Write a post" })).toBeVisible();

  await page.getByRole("button", { name: "Error" }).click();
  const error = page.getByRole("alert").filter({ hasText: "could not be loaded" });
  await expect(error).toContainText("The posts could not be loaded.");
  await expect(error).toContainText("The server did not answer in time.");

  await error.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Loaded", exact: true })).toBeVisible();
  const toast = page.getByRole("listitem").filter({ hasText: "Posts loaded." });
  await expect(toast).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Posts loaded." }).first()).toBeAttached();
  await toast.getByRole("button", { name: "Dismiss" }).click();
  await expect(toast).toBeHidden();

  // A message that was dismissed with the pointer does not keep the next one open.
  await page.getByRole("button", { name: "Error" }).click();
  await error.getByRole("button", { name: "Try again" }).click();
  await expect(toast).toBeVisible();
  await expect(toast).toBeHidden({ timeout: 10_000 });
});
