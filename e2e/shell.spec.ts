import { expect, test, type Page } from "@playwright/test";
import { PAGES, SIDEBAR_PAGES } from "./pages";

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) <= 760;

for (const path of ["/settings/backup/no-such-tab", "/no-such-page"]) {
  test(`an unknown address draws the menu and the header once (${path})`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator("h1")).toHaveText("Page not found");
    await expect(page.locator("header")).toHaveCount(1);
    await expect(page.locator("main")).toHaveCount(1);
    if (!isPhone(page)) await expect(page.locator('nav[aria-label="Studio"]:visible')).toHaveCount(1);
  });
}

for (const { path, label, heading } of PAGES) {
  test.describe(`${label} (${path})`, () => {
    test("loads with one h1, a unique title, a lang and the landmarks", async ({ page }) => {
      const errors: string[] = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(path);
      await expect(page.locator("h1")).toHaveCount(1);
      await expect(page.locator("h1")).toHaveText(heading);
      await expect(page).toHaveTitle(path === "/" ? "Home | Pressizo" : `${label} | Pressizo`);
      await expect(page.locator("html")).toHaveAttribute("lang", "en");
      await expect(page.locator("header")).toHaveCount(1);
      await expect(page.locator("main")).toHaveCount(1);
      if (!isPhone(page)) await expect(page.locator('nav[aria-label="Studio"]:visible')).toHaveCount(1);
      expect(errors).toEqual([]);
    });

    test("does not scroll sideways", async ({ page }) => {
      await page.goto(path);
      const overflow = await page.evaluate(() => ({
        doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        body: document.body.scrollWidth - document.body.clientWidth,
      }));
      expect(overflow.doc).toBeLessThanOrEqual(0);
      expect(overflow.body).toBeLessThanOrEqual(0);
    });

    test("the keyboard reaches every control and each one shows a focus outline", async ({ page }) => {
      await page.goto(path);
      // Streamed parts of the page and hydration replace elements; count and tag the controls only once it is quiet.
      await page.waitForLoadState("networkidle");
      const total = await page.evaluate(() => {
        const selector = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';
        const visible = [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => {
          const style = getComputedStyle(el);
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            !(el as HTMLButtonElement).disabled &&
            // A group of radio buttons is one stop: the chosen one. The arrow keys move inside it.
            !(el instanceof HTMLInputElement && el.type === "radio" && !el.checked) &&
            // The frame around tabs hands the focus to the chosen tab at once, so nobody ever stands on it.
            el.getAttribute("role") !== "tablist" &&
            el.getClientRects().length > 0
          );
        });
        visible.forEach((el, i) => el.setAttribute("data-e2e-id", String(i)));
        return visible.length;
      });
      expect(total).toBeGreaterThan(3);

      const reached = new Set<string>();
      const missing: string[] = [];
      /** Judges the control that has the focus. Returns how many buttons its toolbar has, 0 outside a toolbar. */
      const judge = async () => {
        const info = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body) return null;
          const outlined = (node: Element | null) => {
            const s = node ? getComputedStyle(node) : null;
            return s !== null && s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2;
          };
          return {
            id: el.getAttribute("data-e2e-id"),
            name: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30),
            // A toolbar filter draws the outline around its whole box, the label that holds its name and the select.
            outlined: outlined(el) || outlined(el.closest("label")),
            toolbar: el.closest('[role="toolbar"]')?.querySelectorAll("button").length ?? 0,
          };
        });
        if (!info || info.id === null) return 0;
        // A date input has several tab stops (day, month, year, picker) inside one element: judge it on the first.
        if (reached.has(info.id)) return 0;
        if (!info.outlined) missing.push(info.name || info.id);
        reached.add(info.id);
        return info.toolbar;
      };
      for (let i = 0; i < total + 15; i++) {
        await page.keyboard.press("Tab");
        // A toolbar is one tab stop; the arrow keys reach the rest of its buttons (WAI-ARIA toolbar pattern).
        const buttons = await judge();
        for (let b = 1; b < buttons; b++) {
          await page.keyboard.press("ArrowRight");
          await judge();
        }
      }
      // Tabs are one tab stop as well, the chosen tab; the arrow keys open the others (WAI-ARIA tabs pattern). They come
      // last, because opening a tab takes away controls that were tagged above.
      for (const list of await page.getByRole("tablist").all()) {
        const tabs = list.getByRole("tab", { disabled: false });
        const count = await tabs.count();
        const chosen = await tabs.evaluateAll((all) =>
          all.findIndex((tab) => tab.getAttribute("aria-selected") === "true"),
        );
        await tabs.nth(chosen).focus();
        // Lists that follow each other (the languages of the examples on API) no longer stand on the tab that Tab reached.
        await judge();
        for (let n = 1; n < count; n++) {
          await page.keyboard.press("ArrowRight");
          await expect(tabs.nth((chosen + n) % count)).toBeFocused();
          await judge();
        }
      }
      expect(missing, "controls without a visible focus outline").toEqual([]);
      expect(reached.size, "controls reached with the keyboard").toBe(total);
    });
  });
}

test("the skip link is the first stop and moves focus to the content", async ({ page }) => {
  await page.goto("/posts");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
});

test("every navigation entry opens its page and marks it current", async ({ page }) => {
  await page.goto("/");
  for (const { path, label } of SIDEBAR_PAGES) {
    if (isPhone(page)) await page.getByRole("button", { name: "Menu" }).click();
    const nav = page.getByRole("navigation", { name: "Studio" }).locator("visible=true");
    await nav.getByRole("link", { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${path === "/" ? "/$" : path + "$"}`));
    await expect(page.locator("h1")).toHaveText(label);
    if (!isPhone(page)) {
      await expect(
        page.getByRole("navigation", { name: "Studio" }).getByRole("link", { name: label, exact: true }),
      ).toHaveAttribute("aria-current", "page");
    }
  }
});

test("an unknown address answers 404 inside the Studio, with a way home", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page).toHaveTitle("Page not found | Pressizo");
  await expect(page.locator("h1")).toHaveText("Page not found");
  if (isPhone(page)) await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
  else await expect(page.locator('nav[aria-label="Studio"]:visible')).toHaveCount(1);
  // The browser itself notes the 404 of the page; a blocked script or a failed one would be a second line.
  expect(errors.filter((text) => !text.includes("status of 404"))).toEqual([]);
  await page.locator("main").getByRole("link", { name: "Go to Home" }).click();
  await expect(page.locator("h1:visible")).toHaveText("Home");
});

test("an unknown address without a session offers to sign in and shows no menu", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.locator("h1")).toHaveText("Page not found");
  await expect(page.locator("nav")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Menu" })).toHaveCount(0);
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await context.close();
});

test.describe("phone menu", () => {
  test.skip(({ viewport }) => (viewport?.width ?? 1280) > 760, "phone only");

  test("a labelled Menu button opens a sheet and Escape closes it", async ({ page }) => {
    await page.goto("/queue");
    const menu = page.locator("header button", { hasText: "Menu" });
    await expect(menu).toBeVisible();
    await expect(menu).toContainText("Menu");
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    const box = await menu.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    const sheet = page.getByRole("dialog", { name: "Menu" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("link", { name: "Queue", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(menu).toBeFocused();
  });

  test("choosing a page closes the sheet", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("dialog", { name: "Menu" }).getByRole("link", { name: "Team", exact: true }).click();
    await expect(page).toHaveURL(/\/team$/);
    await expect(page.getByRole("dialog", { name: "Menu" })).toBeHidden();
  });

  test("touch targets in the bar and the menu are at least 44px", async ({ page }) => {
    await page.goto("/");
    const bar = page.locator("header button");
    for (const button of await bar.all()) {
      const box = await button.boundingBox();
      expect(box!.height, await button.innerText()).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
    }
    await page.getByRole("button", { name: "Menu" }).click();
    for (const link of await page.getByRole("dialog", { name: "Menu" }).getByRole("link").all()) {
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  });
});

test.describe("sidebar", () => {
  test.skip(({ viewport }) => (viewport?.width ?? 1280) <= 760, "desktop only");

  test("the phone Menu button is not shown on a wide screen", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("header button", { hasText: "Menu" })).toBeHidden();
  });

  test("collapses to a rail that still names every page and marks the current one", async ({ page }) => {
    await page.goto("/calendar");
    const toggle = page.getByRole("button", { name: /^(Collapse|Expand) sidebar$/ });
    const aside = page.locator("aside");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect((await aside.boundingBox())!.width).toBeGreaterThan(200);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect((await aside.boundingBox())!.width).toBeLessThan(80);
    const current = aside.getByRole("link", { name: "Calendar", exact: true });
    await expect(current).toHaveAttribute("aria-current", "page");
    await expect(current.locator("svg")).toBeVisible();
    await expect(aside.getByRole("link", { name: "Posts", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: /^(Collapse|Expand) sidebar$/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  test("a group folds away, keeps the current page listed and is remembered", async ({ page }) => {
    await page.goto("/calendar");
    const nav = page.locator("#studio-nav");
    const social = nav.getByRole("button", { name: "Social", exact: true });
    await expect(social).toHaveAttribute("aria-expanded", "true");
    await expect(async () => {
      if ((await social.getAttribute("aria-expanded")) === "true") await social.click();
      await expect(social).toHaveAttribute("aria-expanded", "false", { timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    await expect(nav.getByRole("link", { name: "Queue", exact: true })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Calendar", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "Posts", exact: true })).toBeVisible();
    await page.reload();
    await expect(social).toHaveAttribute("aria-expanded", "false");
    await social.click();
    await expect(nav.getByRole("link", { name: "Queue", exact: true })).toBeVisible();
  });

  test("the app switcher says honestly that there are no apps yet", async ({ page }) => {
    await page.goto("/");
    await page.locator("aside").getByRole("button", { name: "App: All apps" }).click();
    const menu = page.getByRole("menu");
    await expect(menu).toContainText("No apps yet");
    await expect(menu.getByRole("menuitem", { name: "Open Integrations" })).toBeVisible();
    await expect(menu.getByRole("menuitemradio", { name: "All apps" })).toHaveCSS("cursor", "pointer");
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });
});

test.describe("theme", () => {
  async function choose(page: Page, name: "Light" | "Dark" | "System") {
    await page.getByRole("button", { name: /^Theme:/ }).click();
    await page.getByRole("menuitemradio", { name }).click();
  }

  test("light, dark and system are remembered and System follows the device", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    await choose(page, "Dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await choose(page, "Light");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await choose(page, "System");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.getByRole("button", { name: "Theme: System" })).toBeVisible();
  });
});

test("Ctrl+K opens the palette and Enter jumps to the chosen page", async ({ page }) => {
  test.skip(isPhone(page), "needs a hardware keyboard");
  await page.goto("/");
  const dialog = page.getByRole("dialog", { name: "Search or jump to" });
  // Until the page has hydrated nobody listens for the keys, so they are pressed again until the palette opens.
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await page.keyboard.type("roles");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/team\/roles$/);
  await expect(dialog).toBeHidden();
});

test("the notices panel is at most 420 pixels wide, and as wide as a phone on a phone", async ({ page }) => {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("notices-button").click();
    const panel = page.getByRole("dialog", { name: "Notifications" });
    await expect(panel).toBeVisible();
    const box = await panel.evaluate((el) => ({ width: el.clientWidth, content: el.scrollWidth }));
    if (width === 390) expect(box.width).toBe(390);
    else expect(box.width).toBeLessThanOrEqual(420);
    expect(box.content).toBeLessThanOrEqual(box.width);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  }
});
