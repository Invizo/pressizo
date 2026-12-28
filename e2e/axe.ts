import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

export type Theme = "light" | "dark";
export const THEMES: Theme[] = ["light", "dark"];

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/** Opens a page with the theme chosen before first paint. */
export async function openInTheme(page: Page, path: string, theme: Theme) {
  await page.addInitScript((t) => localStorage.setItem("studio-theme", t), theme);
  await page.goto(path);
  await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme);
}

/** Waits for running transitions to end, so axe measures the final colours. Endless animations are left out. */
async function settled(page: Page) {
  await page.evaluate(async () => {
    const ending = document
      .getAnimations()
      .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime));
    await Promise.allSettled(ending.map((a) => a.finished));
  });
}

/** Accessibility problems on the page as it is now. The spec fails the build on serious and critical ones. */
export async function seriousViolations(page: Page) {
  await settled(page);
  const found = await new AxeBuilder({ page }).withTags(TAGS).disableRules("target-size").analyze();
  // The assistant's field stays at the foot of the window while the page scrolls under it. axe measures only the part
  // of a button that is not covered at this moment, so the sizes are read without the field.
  const showField = (visibility: string) =>
    page.evaluate((v) => {
      const field = document.querySelector<HTMLElement>("[data-assistant-field]");
      if (field) field.style.visibility = v;
    }, visibility);
  await showField("hidden");
  const sizes = await new AxeBuilder({ page }).withRules("target-size").analyze();
  await showField("");
  return [...found.violations, ...sizes.violations]
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({
      rule: v.id,
      impact: v.impact,
      help: v.help,
      targets: v.nodes.map((n) => n.target.join(" ")).slice(0, 5),
    }));
}
