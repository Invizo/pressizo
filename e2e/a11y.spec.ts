import { expect, test } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { PAGES } from "./pages";

for (const theme of THEMES) {
  test.describe(`${theme} theme`, () => {
    for (const { path, label } of PAGES) {
      test(`${label} (${path}) has no serious or critical accessibility issues`, async ({ page }) => {
        await openInTheme(page, path, theme);
        expect(await seriousViolations(page)).toEqual([]);
      });
    }

    test("open menus, sheet and palette have no serious or critical issues", async ({ page }, info) => {
      const phone = (info.project.use.viewport?.width ?? 1280) <= 760;
      await openInTheme(page, "/team", theme);

      if (phone) {
        await page.locator("header button", { hasText: "Menu" }).click();
        await expect(page.getByRole("dialog", { name: "Menu" })).toBeVisible();
        expect(await seriousViolations(page), "phone menu").toEqual([]);
        await page.keyboard.press("Escape");
      } else {
        await page.locator("aside").getByRole("button", { name: /^App:/ }).click();
        await expect(page.getByRole("menu")).toBeVisible();
        expect(await seriousViolations(page), "app switcher").toEqual([]);
        await page.keyboard.press("Escape");
      }

      await page.getByRole("button", { name: /^Theme:/ }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      expect(await seriousViolations(page), "theme menu").toEqual([]);
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: "Search or jump to" }).click();
      await expect(page.getByRole("dialog", { name: "Search or jump to" })).toBeVisible();
      expect(await seriousViolations(page), "palette").toEqual([]);
    });

    test("notices, folded steps, form messages and missing pages have no serious or critical issues", async ({
      page,
    }) => {
      await openInTheme(page, "/", theme);
      await page.waitForLoadState("networkidle");
      await page.getByText("Setup steps").click();
      await expect(page.getByText("CLOUDFLARE_API_TOKEN")).toBeVisible();
      // The click scrolls the page on phones. Controls half under the sticky top bar count as too small to tap.
      await page.evaluate(() => window.scrollTo(0, 0));
      expect(await seriousViolations(page), "traffic setup steps").toEqual([]);

      await page.getByTestId("notices-button").click();
      await expect(page.getByRole("dialog", { name: "Notifications" })).toBeVisible();
      expect(await seriousViolations(page), "notices").toEqual([]);

      await page.goto("/plan");
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", { name: "New idea" }).click();
      const form = page.getByRole("dialog", { name: "New idea" });
      await form.getByRole("button", { name: "Save idea" }).click();
      await expect(form.getByRole("alert")).toBeVisible();
      expect(await seriousViolations(page), "idea without text").toEqual([]);

      for (const [path, title] of [
        ["/no-such-page", "Page not found"],
        ["/posts/00000000-0000-4000-8000-000000000000", "Post not found"],
        ["/compose?post=00000000-0000-4000-8000-000000000000", "Draft not found"],
      ] as const) {
        await page.goto(path);
        await expect(page.locator("h1:visible")).toHaveText(title);
        expect(await seriousViolations(page), title).toEqual([]);
      }
    });
  });
}

test("the checker really catches an unlabeled input", async ({ page }) => {
  await openInTheme(page, "/team", "light");
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.type = "text";
    document.querySelector("main")!.appendChild(input);
  });
  const found = await seriousViolations(page);
  expect(found.map((v) => v.rule)).toContain("label");
});
