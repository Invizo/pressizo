import { expect, test, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { PAGES } from "./pages";

// Task 20.4: the Delivery Gate's mechanical checks run over every screen in both themes,
// at 1280 and 390 px (the two default projects). Judgement items (purpose of visual choices, copy, invented data)
// are recorded by hand. Each screen is listed with what failed, so a failure names the screen.

const DASH = /[\u2014\u2013]/;

type Found = { title: string; h1: number; problems: string[] };

async function inspect(page: Page, path: string, phone: boolean): Promise<Found> {
  const problems: string[] = [];
  const facts = await page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    };
    const name = (el: Element) =>
      (
        el.getAttribute("aria-label") ||
        el.getAttribute("aria-labelledby") ||
        el.getAttribute("title") ||
        (el as HTMLElement).innerText ||
        el.querySelector("img[alt]")?.getAttribute("alt") ||
        ""
      ).trim();
    const small: string[] = [];
    const unnamed: string[] = [];
    const deadHref: string[] = [];
    const hrefs = new Set<string>();
    const notPointer: string[] = [];
    for (const el of document.querySelectorAll(
      "a[href], button, input:not([type=hidden]), select, textarea",
    )) {
      if (!visible(el)) continue;
      const tag = el.tagName.toLowerCase();
      const label = (tag + " " + (name(el) || el.id || "(no name)")).slice(0, 60);
      const labelled = (el as HTMLInputElement).labels?.length || name(el);
      if (!labelled) unnamed.push(label);
      if (tag === "a") {
        const href = el.getAttribute("href") ?? "";
        if (href === "#" || href === "") deadHref.push(label);
        else if (href.startsWith("/")) hrefs.add(href);
      }
      const r = el.getBoundingClientRect();
      const inlineLink = tag === "a" && !!el.closest("p, li, dd, td, span[class*=text]") && r.height < 40;
      const checkboxLike = tag === "input" && ["checkbox", "radio"].includes((el as HTMLInputElement).type);
      if (!inlineLink && !checkboxLike && (r.height < 44 || r.width < 44)) {
        // A control inside a bigger tappable label or row counts as its label's size.
        const host = el.closest("label");
        const hr = host?.getBoundingClientRect();
        if (!(hr && hr.height >= 44 && hr.width >= 44))
          small.push(`${label} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      if (
        (tag === "button" || tag === "a") &&
        !(el as HTMLButtonElement).disabled &&
        el.getAttribute("aria-disabled") !== "true" &&
        getComputedStyle(el).cursor !== "pointer"
      )
        notPointer.push(label);
    }
    return {
      lang: document.documentElement.lang,
      title: document.title,
      h1: [...document.querySelectorAll("h1")].filter(visible).length,
      mains: document.querySelectorAll("main").length,
      navs: document.querySelectorAll("nav, [role=navigation]").length,
      skip: [...document.querySelectorAll("a")].some((a) => /skip to/i.test(a.textContent ?? "")),
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      text: document.body.innerText,
      small,
      unnamed,
      deadHref,
      notPointer,
      hrefs: [...hrefs],
    };
  });
  if (!facts.lang) problems.push("html has no lang");
  if (!facts.title.trim()) problems.push("no title");
  if (facts.h1 !== 1) problems.push(`${facts.h1} visible h1 (needs exactly one)`);
  if (facts.mains !== 1) problems.push(`${facts.mains} main landmarks`);
  if (facts.navs < 1) problems.push("no navigation landmark");
  if (!facts.skip) problems.push("no skip link");
  if (facts.overflow) problems.push("sideways scrolling");
  if (DASH.test(facts.text)) problems.push("a dash character in the visible text");
  for (const u of facts.unnamed) problems.push(`no accessible name: ${u}`);
  for (const d of facts.deadHref) problems.push(`link goes nowhere: ${d}`);
  for (const n of facts.notPointer) problems.push(`no pointer cursor: ${n}`);
  if (phone) for (const s of facts.small.slice(0, 6)) problems.push(`target under 44 px: ${s}`);
  for (const href of facts.hrefs) {
    // Connect with GitHub leads out to GitHub and back, and would really connect an account: its first answer is enough.
    const maxRedirects = href.includes("/api/github/") ? 0 : 3;
    const res = await page.request.get(href, { maxRedirects, failOnStatusCode: false });
    if (res.status() >= 400) problems.push(`link ${href} answers ${res.status()}`);
  }
  const axe = await seriousViolations(page);
  for (const v of axe) problems.push(`axe ${v.rule}: ${v.targets.join(" | ")}`);
  void path;
  return { title: facts.title, h1: facts.h1, problems };
}

for (const theme of THEMES) {
  test(`Delivery Gate, mechanical checks on every screen, ${theme} theme`, async ({ page }, info) => {
    test.setTimeout(300_000);
    const phone = (info.project.use.viewport?.width ?? 1280) <= 760;
    const failures: string[] = [];
    const titles = new Map<string, string>();
    for (const { path } of PAGES) {
      await openInTheme(page, path, theme);
      await page.waitForLoadState("networkidle");
      await page.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)));
      const found = await inspect(page, path, phone);
      for (const p of found.problems) failures.push(`${path}: ${p}`);
      const clash = titles.get(found.title);
      if (clash) failures.push(`${path}: title "${found.title}" is also the title of ${clash}`);
      titles.set(found.title, path);

      // Keyboard: the first Tab stop is the skip link and it shows a focus ring.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press("Tab");
      const ring = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return "nothing focused";
        const s = getComputedStyle(el);
        return s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2 ? "ok" : "no focus ring";
      });
      if (ring !== "ok") failures.push(`${path}: first Tab stop: ${ring}`);
    }

    // Reduced motion: nothing keeps moving when the member asks for none.
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const { path } of PAGES) {
      await openInTheme(page, path, theme);
      const moving = await page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((a) => a.playState === "running" && a.effect?.getComputedTiming().iterations === Infinity)
            .length,
      );
      if (moving > 0) failures.push(`${path}: ${moving} endless animations under prefers-reduced-motion`);
    }
    expect(failures).toEqual([]);
  });
}

// Nothing in a network's rows may sit on top of its name at any width the Studio is used at (seen at about 1028 px).
for (const width of [1280, 1028, 390]) {
  test(`Accounts: nothing overlaps a network name at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/accounts");
    const overlaps = await page.evaluate(() => {
      const hits: string[] = [];
      const names = [...document.querySelectorAll('[data-testid="network-name"]')];
      for (const el of names) {
        const name = el.getBoundingClientRect();
        for (const other of el.closest("tbody")!.querySelectorAll("p, button, input, td span")) {
          const box = other.getBoundingClientRect();
          const x = Math.min(name.right, box.right) - Math.max(name.left, box.left);
          const y = Math.min(name.bottom, box.bottom) - Math.max(name.top, box.top);
          if (x > 1 && y > 1) hits.push(`${el.textContent}: ${other.textContent}`);
        }
      }
      return names.length === 0 ? ["no network names found"] : hits;
    });
    expect(overlaps).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
