import { expect, test, type Locator, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";
import { monthTitle, periodTitle, shiftPeriod } from "../packages/core/src/plan/periods";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from ideas`;
    await sql`delete from writing_skills`;
    await sql`delete from social_posts`;
    await sql`delete from posts where app_slug like 'e2e-%'`;
    await sql`delete from apps where slug like 'e2e-%'`;
  });
}

test.beforeEach(async () => {
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled, social_enabled, in_site) values ('e2e-gridora', 'Gridora', true, true, true)`;
  });
});
test.afterAll(clean);

/** Today in the workspace time zone of the test Studio, as 2027-03-14. */
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
const thisMonth = () => today().slice(0, 7);

/** Ideas far enough ahead that no test run catches up with them. The board of March 2028 is the first quarter. */
async function planned() {
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled, social_enabled, in_site) values ('e2e-stackly', 'Stackly', true, true, true)`;
    await sql`insert into ideas (text, app_slug, kind, planned_on, planned_exact) values
      ('Spring stocktake', 'e2e-gridora', 'blog', '2028-03-14', true),
      ('Summer opening hours', 'e2e-gridora', 'social', '2028-07-01', false),
      ('Stackly in spring', 'e2e-stackly', 'both', '2028-03-01', false),
      ('January audit', 'e2e-gridora', 'blog', '2028-01-01', false),
      ('Some day', 'e2e-gridora', 'both', null, false)`;
  });
}

const BOARD = "/plan?view=board&month=2028-03";
const column = (page: Page, key: string) => page.locator(`section[data-month="${key}"]`);
const cards = (page: Page) => page.getByTestId("idea");
const card = (page: Page, title: string) => cards(page).filter({ hasText: title });
const panel = (page: Page) => page.getByRole("dialog");
const newIdea = (page: Page) => panel(page).getByRole("textbox", { name: "Idea", exact: true });
const views = (page: Page) => page.getByRole("group", { name: "Show the plan as" });
const counts = (page: Page) => page.getByTestId("plan-counts");

/** The page is interactive once the toolbar has hydrated. */
async function ready(page: Page) {
  await page.waitForLoadState("networkidle");
}

const plannedOf = (title: string) =>
  withDb(async (sql) => {
    const rows =
      await sql`select planned_on::text as day, planned_exact as exact from ideas where text = ${title}`;
    return rows[0] ? { day: rows[0].day as string | null, exact: rows[0].exact as boolean } : null;
  });

/** True when one element lies over part of the other. */
async function overlaps(page: Page, a: string, b: string) {
  return page.evaluate(
    ([one, two]) => {
      const [x, y] = [one!, two!].map((s) => document.querySelector(s)!.getBoundingClientRect());
      return x!.top < y!.bottom && y!.top < x!.bottom && x!.left < y!.right && y!.left < x!.right;
    },
    [a, b],
  );
}

/** How far each column reaches below the last thing in it. */
const roomBelow = (columns: Locator) =>
  columns.evaluateAll((els) =>
    els.map((e) =>
      Math.round(e.getBoundingClientRect().bottom - e.lastElementChild!.getBoundingClientRect().bottom),
    ),
  );

const lane = (page: Page, key: string) => page.locator(`section[data-lane="${key}"]`);

/** Gives an idea a social post with this status. */
const socialPostOf = (idea: string, status: string) =>
  withDb(async (sql) => {
    const [post] = await sql`
      insert into social_posts (main_text, status, author_name) values (${idea}, ${status}, 'Owner') returning id`;
    await sql`update ideas set social_post_id = ${post!.id} where text = ${idea}`;
  });

test.describe("the plan by stage", () => {
  test("the plan opens with a lane for each stage, with counts, whatever month the ideas are for", async ({
    page,
  }) => {
    await planned();
    await socialPostOf("Summer opening hours", "draft");
    await socialPostOf("Stackly in spring", "published");
    await page.goto("/plan");
    await ready(page);
    await expect(page.getByTestId("plan-title")).toHaveText("By stage");
    await expect(views(page).getByRole("link", { name: "Stages" })).toHaveAttribute("aria-current", "page");
    const lanes = page.getByTestId("plan-stages").locator("> section");
    await expect(lanes.locator("h3")).toHaveText(["Ideas", "Being written", "Scheduled", "Published"]);
    for (const [key, count, title] of [
      ["idea", "3 ideas", "Some day"],
      ["drafting", "1 idea", "Summer opening hours"],
      ["published", "1 idea", "Stackly in spring"],
    ] as const) {
      await expect(lane(page, key).getByText(count, { exact: true })).toBeAttached();
      await expect(lane(page, key)).toContainText(title);
    }
    await expect(lane(page, "scheduled").getByText("0 ideas", { exact: true })).toBeAttached();
    await expect(lane(page, "scheduled")).toContainText("No post has a date yet.");
    // The soonest planned idea comes first and the one without a month last.
    await expect(lane(page, "idea").getByTestId("idea").first()).toContainText("January audit");
    await expect(lane(page, "idea").getByTestId("idea").last()).toContainText("Some day");
    // A lane ends where its content ends.
    expect(Math.max(...(await roomBelow(lanes)))).toBeLessThanOrEqual(12);

    // Each card has its next step: the draft continues in the composer.
    await expect(
      card(page, "Summer opening hours").getByRole("link", { name: "Continue Summer opening hours" }),
    ).toHaveAttribute("href", /\/compose\?post=/);

    await views(page).getByRole("link", { name: "Months" }).click();
    await expect(page).toHaveURL(/view=board/);
    await expect(page.getByTestId("plan-title")).toHaveText(periodTitle("board", thisMonth()));
    await views(page).getByRole("link", { name: "Stages" }).click();
    await expect(page.getByTestId("plan-stages")).toBeVisible();
  });

  test("an idea whose post failed stands first in Scheduled and says Failed", async ({ page }) => {
    await planned();
    await socialPostOf("January audit", "queued");
    await socialPostOf("Summer opening hours", "failed");
    await page.goto("/plan");
    await ready(page);
    const inLane = lane(page, "scheduled").getByTestId("idea");
    await expect(inLane).toHaveCount(2);
    await expect(inLane.first()).toContainText("Summer opening hours");
    await expect(inLane.first().getByText("Failed", { exact: true })).toBeVisible();
    await expect(inLane.last().getByText("Failed", { exact: true })).toHaveCount(0);
  });

  test("a long lane starts with eight cards and shows the rest when asked", async ({ page }) => {
    await withDb(
      (sql) =>
        sql`insert into ideas (text, app_slug) select 'Idea number ' || n, 'e2e-gridora' from generate_series(1, 11) n`,
    );
    await page.goto("/plan");
    await ready(page);
    await expect(cards(page)).toHaveCount(8);
    await page.getByRole("button", { name: "Show 3 more in Ideas" }).click();
    await expect(cards(page)).toHaveCount(11);
  });
});

test.describe("the plan on screen", () => {
  test("an empty plan says what to do first, and the side panel is closed", async ({ page }) => {
    await page.goto("/plan");
    await expect(page.locator("h1")).toHaveText("Content plan");
    await expect(page.getByText("No ideas saved yet")).toBeVisible();
    await expect(page.getByText(/Press New idea to write the first one/)).toBeVisible();
    await expect(page.getByTestId("idea-panel")).toHaveCount(0);
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "New idea" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Writing skills" })).toBeVisible();
  });

  test("the board of a quarter has a column for Unscheduled and one for each month, with their counts", async ({
    page,
  }) => {
    await planned();
    await page.goto(BOARD);
    await ready(page);
    await expect(page.getByTestId("plan-title")).toHaveText("Q1 2028");
    await expect(views(page).getByRole("link", { name: "Months" })).toHaveAttribute("aria-current", "page");
    const columns = page.getByTestId("plan-months").locator("> section");
    await expect(columns).toHaveCount(4);
    await expect(columns.locator("h3")).toHaveText(["Unscheduled", "January", "February", "March"]);
    await expect(column(page, "none").getByText("1 idea", { exact: true })).toBeAttached();
    await expect(column(page, "2028-01").getByText("1 idea", { exact: true })).toBeAttached();
    await expect(column(page, "2028-02").getByText("0 ideas", { exact: true })).toBeAttached();
    await expect(column(page, "2028-03").getByText("2 ideas", { exact: true })).toBeAttached();
    await expect(column(page, "2028-03").getByTestId("idea")).toHaveCount(2);
    await expect(
      column(page, "2028-02").getByRole("button", { name: "Add idea to February 2028" }),
    ).toBeVisible();
    await expect(column(page, "none").getByRole("button", { name: "Add idea", exact: true })).toBeVisible();
    // The summer idea is outside the quarter and says so, and the totals count only what is shown.
    await expect(page.getByTestId("plan-elsewhere")).toHaveText(
      "1 more idea is planned outside these dates.",
    );
    await expect(counts(page)).toContainText("4 ideas");
    // A column ends where its cards end.
    expect(Math.max(...(await roomBelow(columns)))).toBeLessThanOrEqual(12);
  });

  test("the ideas outside the quarter are one link away, and the plan shows that it is loading", async ({
    page,
  }) => {
    await planned();
    await page.goto(BOARD);
    await ready(page);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/plan\?.*_rsc=/, async (route) => {
      await held;
      await route.continue();
    });
    await page.getByRole("link", { name: "Show Q3 2028" }).click();
    await expect(page.locator("[data-loading]")).toHaveCount(1);
    await expect(page.getByTestId("plan-months")).toHaveCSS("opacity", "0.6");
    release();
    await expect(page.getByTestId("plan-title")).toHaveText("Q3 2028");
    await expect(page.locator("[data-loading]")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Show Q1 2028" })).toBeVisible();
  });

  test("each filter is one box that reads App: All, as tall as the buttons beside it and on one line", async ({
    page,
  }) => {
    await planned();
    await page.goto(BOARD);
    await ready(page);
    const wide = (page.viewportSize()?.width ?? 0) >= 1024;
    const boxes = ["App", "Type", "Topic"].map((name) =>
      page.locator("label").filter({ hasText: new RegExp(`^${name}:`) }),
    );
    await expect(boxes[0]!).toContainText("App:All");
    await expect(boxes[1]!).toContainText("Type:Blog + social");
    // No topic is saved yet, so there is nothing to filter by.
    await expect(boxes[2]!).toHaveCount(0);
    for (const box of boxes.slice(0, 2)) {
      const h = (await box.boundingBox())!.height;
      expect(Math.round(h), "box height").toBe(wide ? 32 : 44);
    }
    const middles = await Promise.all(
      [boxes[0]!, boxes[1]!, page.getByRole("link", { name: "Next quarter" }), counts(page)].map(
        async (l) => {
          const b = (await l.boundingBox())!;
          return Math.round(b.y + b.height / 2);
        },
      ),
    );
    if (wide)
      expect(Math.max(...middles) - Math.min(...middles), `centres ${middles}`).toBeLessThanOrEqual(1);
    const reach = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(reach, "no sideways scroll").toBe(true);
    // The chosen text is not cut: its width fits the select's content box (the arrow's padding is taken off).
    for (const name of ["App", "Type"]) {
      const m = await page.getByRole("combobox", { name: new RegExp(`^${name}\\b`) }).evaluate((el) => {
        const select = el as HTMLSelectElement;
        const cs = getComputedStyle(select);
        const probe = document.createElement("span");
        probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${cs.font};letter-spacing:${cs.letterSpacing}`;
        probe.textContent = select.selectedOptions[0]!.text;
        document.body.append(probe);
        const text = probe.getBoundingClientRect().width;
        probe.remove();
        const content = select.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        return { text, content, size: parseFloat(cs.fontSize) };
      });
      expect(m.text, `${name} text ${m.text} in ${m.content}`).toBeLessThanOrEqual(m.content);
      if (!wide) expect(m.size, "select text stays 16 px on touch").toBeGreaterThanOrEqual(16);
    }
    await boxes[1]!.click();
    await expect(page.getByRole("combobox", { name: /^Type\b/ })).toBeFocused();
  });

  test("the plan moves by quarter and comes back to this one", async ({ page }) => {
    await planned();
    await page.goto(BOARD);
    await ready(page);
    const title = page.getByTestId("plan-title");
    await page.getByRole("link", { name: "Next quarter" }).click();
    await expect(title).toHaveText("Q2 2028");
    await expect(page).toHaveURL(/month=2028-06/);
    await page.getByRole("link", { name: "Previous quarter" }).click();
    await page.getByRole("link", { name: "Previous quarter" }).click();
    await expect(title).toHaveText("Q4 2027");
    await page.getByRole("link", { name: "This quarter" }).click();
    await expect(title).toHaveText(periodTitle("board", thisMonth()));
    await expect(page.getByRole("link", { name: "This quarter" })).toHaveCount(0);
  });

  test("the list shows the same quarter, and the year lists all twelve months", async ({ page }) => {
    await planned();
    await page.goto(BOARD);
    await ready(page);
    await views(page).getByRole("link", { name: "List" }).click();
    await expect(page).toHaveURL(/view=list/);
    await expect(views(page).getByRole("link", { name: "List" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("plan-title")).toHaveText("Q1 2028");
    await expect(page.getByTestId("plan-months").locator("> section")).toHaveCount(4);
    await expect(cards(page)).toHaveCount(4);
    if ((page.viewportSize()?.width ?? 0) >= 1024) {
      // On a wide screen each idea is one row, and the stage and Move line up from row to row.
      const rows = await cards(page).evaluateAll((els) =>
        els.map((e) => {
          const r = e.getBoundingClientRect();
          const left = (x: Element) => Math.round(x.getBoundingClientRect().left);
          return {
            h: Math.round(r.height),
            stage: left([...e.querySelectorAll("span")].find((s) => s.textContent === "Idea")!),
            step: left(e.querySelector("[aria-label^='Write']")!),
            move: left(e.querySelector("button[aria-label^='Move']")!),
          };
        }),
      );
      expect(Math.max(...rows.map((r) => r.h)), "one line each").toBeLessThan(56);
      expect(new Set(rows.map((r) => r.stage)).size, "stage column").toBe(1);
      expect(new Set(rows.map((r) => r.step)).size, "next step column").toBe(1);
      expect(new Set(rows.map((r) => r.move)).size, "Move column").toBe(1);
    }

    await views(page).getByRole("link", { name: "Year" }).click();
    await expect(page.getByTestId("plan-title")).toHaveText("2028");
    const months = page.getByTestId("plan-months").locator("> li");
    await expect(months).toHaveCount(12);
    await expect(months.nth(3)).toContainText("Nothing planned");
    await expect(page.getByTestId("plan-months").getByTestId("idea")).toHaveCount(4);
    await expect(page.getByRole("link", { name: "This year" })).toBeVisible();
  });

  test("a filter applies as soon as it changes: one app for a year, then the type", async ({ page }) => {
    await planned();
    await page.goto("/plan?view=year&month=2028-03");
    await ready(page);
    const months = page.getByTestId("plan-months");
    await expect(months.getByTestId("idea")).toHaveCount(4);
    await expect(counts(page)).toContainText("5 ideas");

    await page.getByRole("combobox", { name: /^App\b/ }).selectOption("e2e-gridora");
    await expect(page).toHaveURL(/app=e2e-gridora/);
    await expect(months.getByTestId("idea")).toHaveCount(3);
    await expect(months).not.toContainText("Stackly in spring");
    await expect(page.getByTestId("plan-unplanned")).toContainText("Some day");
    await expect(counts(page)).toContainText("4 ideas");

    await page.getByRole("combobox", { name: /^Type\b/ }).selectOption("blog");
    await expect(page).toHaveURL(/kind=blog/);
    await expect(months).not.toContainText("Summer opening hours");
    await expect(months.getByTestId("idea")).toHaveCount(2);
    await expect(page.getByRole("combobox", { name: /^App\b/ })).toHaveValue("e2e-gridora");

    await page.getByRole("link", { name: "Clear the filter" }).click();
    await expect(page).not.toHaveURL(/app=|kind=/);
    await expect(months.getByTestId("idea")).toHaveCount(4);
    await expect(page.getByRole("link", { name: "Clear the filter" })).toHaveCount(0);
  });

  test("a topic filter applies on change too", async ({ page }) => {
    await withDb(async (sql) => {
      await sql`insert into ideas (text, app_slug, topics) values
        ('Counting tips', 'e2e-gridora', ${["tips"]}), ('Release news', 'e2e-gridora', ${["news"]})`;
    });
    await page.goto("/plan");
    await ready(page);
    await expect(cards(page)).toHaveCount(2);
    await page.getByRole("combobox", { name: /^Topic\b/ }).selectOption("tips");
    await expect(page).toHaveURL(/topic=tips/);
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page)).toContainText("Counting tips");
  });

  test("the old address of the Blog plan opens the plan with the blog filter on", async ({ page }) => {
    await planned();
    await page.goto("/plan/blog?view=year&month=2028-03");
    await expect(page).toHaveURL(/\/plan\?.*kind=blog/);
    await expect(page).toHaveURL(/view=year/);
    await expect(page.locator("h1")).toHaveText("Content plan");
    await expect(page.getByRole("combobox", { name: /^Type\b/ })).toHaveValue("blog");
    await expect(card(page, "Spring stocktake")).toHaveCount(1);
    await expect(card(page, "Stackly in spring")).toHaveCount(1);
    await expect(card(page, "Summer opening hours")).toHaveCount(0);
  });

  test("an idea shows its stage, read from the posts made from it", async ({ page }) => {
    await planned();
    await page.goto(BOARD);
    await ready(page);
    await expect(card(page, "Spring stocktake").getByText("Idea", { exact: true })).toBeVisible();
    await expect(counts(page)).not.toContainText("drafting");

    // A hidden blog post is made from the idea: it is drafting.
    await withDb(async (sql) => {
      const [post] = await sql`
        insert into posts (app_slug, slug, title, date, status)
        values ('e2e-gridora', 'e2e-january-audit', 'January audit', '2028-01-10', 'hidden') returning id`;
      await sql`update ideas set post_id = ${post!.id} where text = 'January audit'`;
    });
    await page.reload();
    await ready(page);
    await expect(card(page, "January audit").getByText("Drafting", { exact: true })).toBeVisible();
    await expect(counts(page)).toContainText("1 drafting");

    await withDb(async (sql) => {
      const [post] = await sql`
        insert into posts (app_slug, slug, title, date, status)
        values ('e2e-gridora', 'e2e-stocktake', 'Spring stocktake', '2028-03-10', 'hidden') returning id`;
      await sql`update ideas set post_id = ${post!.id} where text = 'Spring stocktake'`;
    });
    await page.reload();
    await expect(counts(page)).toContainText("2 drafting");
    await expect(card(page, "Spring stocktake").getByText("Drafting", { exact: true })).toBeVisible();
  });
});

/** Drag on a wide screen. A phone has no pointer to drag with, so the Move menu does the same there. */
async function moveCard(page: Page, title: string, to: string | "none", toLabel: string) {
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    await card(page, title).dragTo(column(page, to));
    return;
  }
  await page.getByRole("button", { name: `Move ${title}` }).click();
  await page.getByRole("menuitem", { name: toLabel }).click();
}

test.describe("planning an idea again", () => {
  test("dragging a card to another month plants it there, also after the page is loaded again", async ({
    page,
  }) => {
    await planned();
    await page.goto(BOARD);
    await ready(page);
    await moveCard(page, "January audit", "2028-03", "March 2028");
    await expect(
      column(page, "2028-03").getByTestId("idea").filter({ hasText: "January audit" }),
    ).toBeVisible();
    await expect(page.getByTestId("plan-notice")).toHaveText("Moved to March 2028.");
    await expect(column(page, "2028-01").getByTestId("idea")).toHaveCount(0);
    expect(await plannedOf("January audit")).toEqual({ day: "2028-03-01", exact: false });

    await page.reload();
    await expect(
      column(page, "2028-03").getByTestId("idea").filter({ hasText: "January audit" }),
    ).toBeVisible();
    await expect(column(page, "2028-03").getByText("3 ideas", { exact: true })).toBeAttached();
  });

  test("a card can be dropped on Unscheduled and takes its month away", async ({ page }) => {
    await planned();
    await page.goto(BOARD);
    await ready(page);
    await moveCard(page, "Stackly in spring", "none", "Unscheduled");
    await expect(
      column(page, "none").getByTestId("idea").filter({ hasText: "Stackly in spring" }),
    ).toBeVisible();
    expect(await plannedOf("Stackly in spring")).toEqual({ day: null, exact: false });
  });

  test("the Move menu works with the keyboard and the focus stays on the card", async ({ page }) => {
    await planned();
    await page.goto(BOARD);
    await ready(page);
    const stocktake = card(page, "Spring stocktake");
    const trigger = page.getByRole("button", { name: "Move Spring stocktake" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    // The month the idea is in is not offered again, and the months of the shown quarter are.
    await expect(menu.getByRole("menuitem", { name: "March 2028" })).toBeDisabled();
    await expect(menu.getByRole("menuitem", { name: "Unscheduled" })).toBeVisible();
    await menu.getByRole("menuitem", { name: "February 2028" }).focus();
    await page.keyboard.press("Enter");

    await expect(page.getByTestId("plan-notice")).toContainText("Moved to February 2028.");
    await expect(
      column(page, "2028-02").getByTestId("idea").filter({ hasText: "Spring stocktake" }),
    ).toBeVisible();
    await expect(stocktake).toBeFocused();
    expect(await plannedOf("Spring stocktake")).toEqual({ day: "2028-02-01", exact: false });
    // The day the idea had is gone with the move, and the notice says so.
    await expect(page.getByTestId("plan-notice")).toContainText("It no longer has a fixed day.");
  });

  test("months that have passed take no moved idea and offer no new one", async ({ page }) => {
    const past = shiftPeriod("year", thisMonth(), -1).slice(0, 4) + "-03";
    const before = (() => {
      const [y, m] = thisMonth().split("-").map(Number) as [number, number];
      return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
    })();
    await withDb(
      (sql) => sql`insert into ideas (text, app_slug, planned_on, planned_exact) values
        ('Counted last year', 'e2e-gridora', ${`${past}-14`}, true),
        ('Waits for a month', 'e2e-gridora', null, false)`,
    );
    const add = page.getByRole("button", { name: /^Add idea to / });

    // A quarter that is over: its ideas stay, nothing can be added, and a drop is refused.
    await page.goto(`/plan?view=board&month=${past}`);
    await ready(page);
    await expect(card(page, "Counted last year")).toBeVisible();
    await expect(add).toHaveCount(0);
    await card(page, "Waits for a month").dragTo(column(page, past));
    await expect(
      column(page, "none").getByTestId("idea").filter({ hasText: "Waits for a month" }),
    ).toBeVisible();
    expect(await plannedOf("Waits for a month")).toEqual({ day: null, exact: false });
    await expect(page.getByTestId("plan-notice")).toHaveText("");

    // The month before this one, in the quarter of this month or the one before it.
    await page.goto(`/plan?view=board&month=${before}`);
    await ready(page);
    await card(page, "Waits for a month").dragTo(column(page, before));
    await expect(
      column(page, "none").getByTestId("idea").filter({ hasText: "Waits for a month" }),
    ).toBeVisible();
    expect(await plannedOf("Waits for a month")).toEqual({ day: null, exact: false });
    await expect(column(page, before).getByRole("button", { name: /^Add idea to / })).toHaveCount(0);

    // The Move menu starts with this month.
    await page.getByRole("button", { name: "Move Waits for a month" }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: monthTitle(thisMonth()) })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: monthTitle(before) })).toHaveCount(0);
  });

  test("this month and the months after it offer a new idea, and the form begins with today", async ({
    page,
  }) => {
    await page.goto("/plan?view=board");
    await ready(page);
    const add = column(page, thisMonth()).getByRole("button", {
      name: `Add idea to ${monthTitle(thisMonth())}`,
    });
    await expect(add).toBeVisible();
    await add.click();
    await expect(
      panel(page).getByRole("heading", { name: `New idea for ${monthTitle(thisMonth())}` }),
    ).toBeVisible();
    const months = panel(page).getByLabel("Month", { exact: true }).locator("option");
    await expect(months.nth(0)).toHaveText("No month yet");
    await expect(months.nth(1)).toHaveAttribute("value", thisMonth());
    await expect(panel(page).getByLabel("Day", { exact: true }).locator("option").nth(1)).toHaveAttribute(
      "value",
      today(),
    );
  });

  test("when the Studio refuses a move, the card goes back and the reason is shown", async ({ page }) => {
    await planned();
    await page.route("**/api/ideas/*", (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({
            status: 400,
            json: {
              code: "planned_past",
              message: "That date has passed. Choose this month, a later one, or no date.",
            },
          })
        : route.continue(),
    );
    await page.goto(BOARD);
    await ready(page);
    await moveCard(page, "January audit", "2028-03", "March 2028");
    await expect(page.getByTestId("plan-notice")).toHaveText(
      "That date has passed. Choose this month, a later one, or no date.",
    );
    await expect(
      column(page, "2028-01").getByTestId("idea").filter({ hasText: "January audit" }),
    ).toBeVisible();
    await expect(
      column(page, "2028-03").getByTestId("idea").filter({ hasText: "January audit" }),
    ).toHaveCount(0);
    expect(await plannedOf("January audit")).toEqual({ day: "2028-01-01", exact: false });
  });
});

test.describe("the side panel", () => {
  test("New idea opens the panel, Close shuts it and the focus goes back to the button", async ({ page }) => {
    await planned();
    await page.goto(BOARD);
    await ready(page);
    await expect(panel(page)).toHaveCount(0);
    await page.getByRole("button", { name: "New idea" }).click();
    await expect(panel(page).getByRole("heading", { name: "New idea", exact: true })).toBeVisible();
    await expect(newIdea(page)).toBeFocused();
    await page.getByRole("button", { name: "Close new idea" }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "New idea" })).toBeFocused();
  });

  test("Escape in the editor leaves the editor, the next Escape closes the panel and the focus goes back", async ({
    page,
  }) => {
    await planned();
    await page.goto(BOARD);
    await ready(page);
    const opener = page.getByRole("button", { name: "New idea" });
    await opener.click();
    await expect(newIdea(page)).toBeFocused();
    await page.keyboard.type("Half a thought");
    await page.keyboard.press("Escape");
    await expect(newIdea(page)).not.toBeFocused();
    await expect(panel(page)).toBeVisible();
    await expect(newIdea(page)).toHaveText("Half a thought");
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(opener).toBeFocused();

    // An idea opened from its card: the focus returns to the card's title.
    const title = card(page, "Spring stocktake").getByRole("button", {
      name: "Spring stocktake",
      exact: true,
    });
    await title.click();
    await expect(panel(page).getByRole("heading", { name: "Idea details", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(title).toBeFocused();
  });

  test("a card opens its idea in the panel, and Close idea details shuts it", async ({ page }) => {
    await planned();
    await page.goto(BOARD);
    await ready(page);
    await card(page, "Spring stocktake")
      .getByRole("button", { name: "Spring stocktake", exact: true })
      .click();
    const idea = page.getByTestId("idea-panel");
    await expect(idea).toContainText("Spring stocktake");
    await expect(idea).toContainText("Gridora");
    await expect(idea.getByRole("button", { name: "Turn into blog post" })).toBeVisible();
    await expect(idea.getByRole("button", { name: "Turn into social post" })).toHaveCount(0);
    await page.getByRole("button", { name: "Close idea details" }).click();
    await expect(panel(page)).toHaveCount(0);
  });

  test("from a month the panel opens with that month chosen, and bold text is kept", async ({ page }) => {
    await planned();
    await page.goto(BOARD);
    await ready(page);
    await column(page, "2028-02").getByRole("button", { name: "Add idea to February 2028" }).click();
    await expect(panel(page).getByRole("heading", { name: "New idea for February 2028" })).toBeVisible();
    await expect(newIdea(page)).toBeFocused();
    await expect(panel(page).getByLabel("Month", { exact: true })).toHaveValue("2028-02");
    await page.keyboard.press("ControlOrMeta+b");
    await page.keyboard.type("Count first");
    await page.keyboard.press("ControlOrMeta+b");
    await page.keyboard.type(", then sell");
    await panel(page).getByRole("button", { name: "Save idea" }).click();
    await expect(page.getByTestId("plan-notice")).toHaveText("Idea saved for February 2028.");
    const saved = column(page, "2028-02").getByTestId("idea");
    await expect(saved).toContainText("Count first, then sell");
    expect(
      await withDb(
        (sql) => sql`select text, planned_on::text as day from ideas where text like '%then sell'`,
      ),
    ).toEqual([{ text: "**Count first**, then sell", day: "2028-02-01" }]);
  });

  test("the message that asks for text goes away on typing, and a refused idea keeps its text", async ({
    page,
  }) => {
    // The server has only this answer, so the message about an empty idea can only come from the form itself: an
    // answer that arrives after the first letter would stay on screen.
    await page.route("**/api/ideas", (route) =>
      route.fulfill({
        status: 400,
        json: {
          code: "planned_past",
          message: "That date has passed. Choose this month, a later one, or no date.",
        },
      }),
    );
    await page.goto("/plan");
    await ready(page);
    await page.getByRole("button", { name: "New idea" }).click();
    const form = panel(page);
    await form.getByRole("button", { name: "Save idea" }).click();
    await expect(form.getByRole("alert")).toHaveText("Write the idea first. A few words are enough.");
    await newIdea(page).click();
    await page.keyboard.type("C");
    await expect(form.getByRole("alert")).toHaveCount(0);

    await page.keyboard.type("ount the shelves");
    await form.getByRole("button", { name: "Save idea" }).click();
    await expect(form.getByRole("alert")).toHaveText(
      "That date has passed. Choose this month, a later one, or no date.",
    );
    await expect(newIdea(page)).toHaveText("Count the shelves");
  });

  test("a saved idea closes the panel and is marked in its month until the next action", async ({ page }) => {
    const month = thisMonth();
    await page.goto("/plan?view=board");
    await ready(page);
    await page.getByRole("button", { name: `Add idea to ${monthTitle(month)}` }).click();
    await expect(newIdea(page)).toBeFocused();
    await page.keyboard.type("Count the shelves");
    await panel(page).getByRole("button", { name: "Save idea" }).click();

    await expect(page.getByTestId("plan-notice")).toHaveText(`Idea saved for ${monthTitle(month)}.`);
    await expect(panel(page)).toHaveCount(0);
    const saved = column(page, month).getByTestId("idea");
    await expect(saved).toContainText("Just saved");
    await expect(saved).toBeFocused();
    await expect(saved).toBeInViewport();
    expect(await overlaps(page, '[data-testid="plan-notice"]', '[data-testid="idea"]')).toBe(false);

    await page.getByRole("button", { name: "New idea" }).click();
    await expect(newIdea(page)).toBeFocused();
    await expect(newIdea(page)).toHaveText("");
    await expect(page.getByTestId("plan-notice")).toHaveText("");
    await page.getByRole("button", { name: "Close new idea" }).click();
    await expect(saved).not.toContainText("Just saved");
  });

  test("an idea saved for a month the plan does not show can be shown from the confirmation", async ({
    page,
  }) => {
    await page.goto("/plan?view=board");
    await ready(page);
    await page.getByRole("button", { name: "New idea" }).click();
    await newIdea(page).click();
    await page.keyboard.type("Count the shelves");
    const months = panel(page).getByLabel("Month", { exact: true });
    const later = (await months.locator("option").nth(5).getAttribute("value"))!;
    await months.selectOption(later);
    await panel(page).getByRole("button", { name: "Save idea" }).click();
    const notice = page.getByTestId("plan-notice");
    await expect(notice).toContainText(`Idea saved for ${monthTitle(later)}.`);
    await expect(cards(page)).toHaveCount(0);
    const show = notice.getByRole("link", { name: `Show ${monthTitle(later)}` });
    await expect(show).toBeFocused();
    await show.click();
    await expect(column(page, later)).toBeVisible();
    await expect(cards(page)).toContainText("Just saved");
    await expect(cards(page)).toBeFocused();
  });

  test("an idea planned for a day that has passed can still be changed", async ({ page }) => {
    const day = `${Number(today().slice(0, 4)) - 1}-03-14`;
    await withDb(
      (sql) =>
        sql`insert into ideas (text, app_slug, planned_on, planned_exact) values ('Old plan', 'e2e-gridora', ${day}, true)`,
    );
    await page.goto(`/plan?view=board&month=${day.slice(0, 7)}`);
    await ready(page);
    await card(page, "Old plan").getByRole("button", { name: "Old plan", exact: true }).click();
    await panel(page).getByRole("button", { name: "Edit" }).click();
    const [month, dayField] = [
      panel(page).getByLabel("Month", { exact: true }),
      panel(page).getByLabel("Day", { exact: true }),
    ];
    await expect(month).toHaveValue(day.slice(0, 7));
    await expect(dayField).toHaveValue(day);
    // Looking at another month and coming back finds the stored day again, the only one that can be saved there.
    await month.selectOption("");
    await month.selectOption(day.slice(0, 7));
    await expect(dayField).toHaveValue(day);
    await expect(dayField.locator("option")).toHaveCount(1);
    await panel(page)
      .getByLabel(/Topics, separated/)
      .fill("stock");
    await panel(page).getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByTestId("plan-notice")).toHaveText("Idea changed.");
    await card(page, "Old plan").getByRole("button", { name: "Old plan", exact: true }).click();
    await expect(page.getByTestId("idea-panel")).toContainText("#stock");
  });
});

test.describe("from an idea to a post", () => {
  test("idea to post: save 'Black Friday stock tips', turn it into a social post, the composer opens with the text and the idea links to it", async ({
    page,
  }) => {
    await page.goto("/plan");
    await ready(page);
    await page.getByRole("button", { name: "New idea" }).click();
    await newIdea(page).click();
    await page.keyboard.type("Black Friday stock tips");
    await panel(page).getByLabel("App", { exact: true }).selectOption("e2e-gridora");
    await panel(page)
      .getByLabel(/Topics, separated/)
      .fill("Black Friday, tips");
    await panel(page).getByRole("button", { name: "Save idea" }).click();
    const saved = lane(page, "idea").getByTestId("idea");
    await expect(saved).toContainText("Black Friday stock tips");
    await expect(saved).toContainText("Gridora");

    await saved.getByRole("button", { name: "Black Friday stock tips", exact: true }).click();
    await expect(page.getByTestId("idea-panel")).toContainText("#black friday");
    await page.getByRole("button", { name: "Turn into social post" }).click();
    await page.waitForURL(/\/compose\?post=/);
    await page.waitForLoadState("networkidle");
    await expect(page.getByLabel("Post text")).toHaveValue("Black Friday stock tips");

    await page.goto("/plan");
    await ready(page);
    await expect(lane(page, "drafting").getByTestId("idea")).toContainText("Black Friday stock tips");
    await card(page, "Black Friday stock tips")
      .getByRole("button", { name: "Black Friday stock tips", exact: true })
      .click();
    await expect(
      page.getByTestId("idea-panel").getByRole("link", { name: "Open the social post" }),
    ).toBeVisible();
  });

  test("an idea with an app turns into a hidden blog post", async ({ page }) => {
    await withDb(
      (sql) =>
        sql`insert into ideas (text, app_slug, kind) values ('How to count stock before a sale', 'e2e-gridora', 'both')`,
    );
    await page.goto("/plan");
    await ready(page);
    await card(page, "How to count stock")
      .getByRole("button", { name: /^How to count stock/ })
      .click();
    await page.getByTestId("idea-panel").getByRole("button", { name: "Turn into blog post" }).click();
    await page.waitForURL(/\/posts\//);
    const rows = await withDb((sql) => sql`select title, status from posts where app_slug = 'e2e-gridora'`);
    expect(rows.map((r) => ({ title: r.title, status: r.status }))).toEqual([
      { title: "How to count stock before a sale", status: "hidden" },
    ]);
  });

  test("a writing skill is added, changed, chosen on an idea and deleted without the idea", async ({
    page,
  }) => {
    await page.goto("/plan");
    await page.getByRole("link", { name: "Writing skills" }).click();
    await expect(page.locator("h1")).toHaveText("Writing skills");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText("No writing skills yet")).toBeVisible();
    await page.getByLabel("Name").fill("Plain steps");
    await page.getByLabel("Instructions").fill("Give the steps in order.");
    await page.getByRole("button", { name: "Save skill" }).click();
    await expect(page.getByTestId("skill-notice")).toHaveText("Skill saved.");

    await page.goto("/plan");
    await ready(page);
    await page.getByRole("button", { name: "New idea" }).click();
    await newIdea(page).click();
    await page.keyboard.type("How to count stock");
    await panel(page).getByLabel("Writing skill").selectOption("Plain steps");
    await panel(page).getByRole("button", { name: "Save idea" }).click();
    await card(page, "How to count stock")
      .getByRole("button", { name: "How to count stock", exact: true })
      .click();
    await expect(page.getByTestId("idea-panel")).toContainText("Plain steps");

    await page.goto("/plan/skills");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Delete Plain steps" }).click();
    await page.getByRole("button", { name: "Delete this skill for good" }).click();
    await expect(page.getByTestId("skill-notice")).toHaveText("Skill deleted.");
    expect(await withDb((sql) => sql`select text, skill_id from ideas`)).toEqual([
      { text: "How to count stock", skill_id: null },
    ]);
  });

  test("the instructions of a skill are written in Markdown, previewed and saved as typed", async ({
    page,
  }) => {
    await page.goto("/plan/skills");
    await page.waitForLoadState("networkidle");
    const box = page.getByLabel("Instructions");
    await page.getByLabel("Name").fill("Plain steps");

    await box.fill("Short words");
    await box.selectText();
    await page.getByRole("button", { name: "Bold" }).click();
    await expect(box).toHaveValue("**Short words**");
    await box.press("ControlOrMeta+b");
    await expect(box).toHaveValue("Short words");
    await box.press("ControlOrMeta+k");
    await expect(box).toHaveValue("[Short words](https://)");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(box).toHaveValue("Short words");

    await box.fill("");
    await box.pressSequentially("## Voice\n- [x] one\ntwo\n\n<example>");
    const written = "## Voice\n- [x] one\n- [ ] two\n<example>";
    await expect(box).toHaveValue(written);

    await page.getByRole("tab", { name: "Preview" }).click();
    const preview = page.getByRole("tabpanel", { name: "Preview" });
    await expect(preview.getByRole("heading", { name: "Voice" })).toBeVisible();
    await expect(preview.getByRole("checkbox")).toHaveCount(2);
    await expect(preview.getByRole("checkbox", { name: "Done", exact: true })).toBeChecked();
    await expect(preview).toContainText("<example>");
    await page.getByRole("tab", { name: "Write" }).click();
    await expect(box).toHaveValue(written);

    await page.getByRole("button", { name: "Save skill" }).click();
    await expect(page.getByTestId("skill-notice")).toHaveText("Skill saved.");
    await expect(box).toHaveValue("");
    await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
    await expect(page.getByTestId("skill")).not.toContainText("##");
    expect(await withDb((sql) => sql`select instructions from writing_skills`)).toEqual([
      { instructions: written },
    ]);
    await page.getByRole("button", { name: "Edit Plain steps" }).click();
    await expect(page.getByTestId("skill").getByLabel("Instructions")).toHaveValue(written);
  });
});

for (const theme of THEMES) {
  test.describe(`accessibility in ${theme} mode`, () => {
    test.beforeEach(planned);

    for (const view of ["stages", "board", "list", "year"]) {
      test(`the ${view} has no serious accessibility problems and no sideways scroll`, async ({ page }) => {
        await openInTheme(page, `/plan?view=${view}&month=2028-03`, theme);
        await expect(cards(page).first()).toBeVisible();
        await page.screenshot({
          path: `test-results/plan/${test.info().project.name}-${theme}-${view}.png`,
          fullPage: true,
        });
        expect(await seriousViolations(page)).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
          true,
        );
      });
    }

    test("the panel has no serious accessibility problems, for a new idea and for an idea", async ({
      page,
    }) => {
      await openInTheme(page, BOARD, theme);
      await ready(page);
      await page.getByRole("button", { name: "New idea" }).click();
      await expect(newIdea(page)).toBeFocused();
      expect(await seriousViolations(page), "new idea").toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(panel(page)).toHaveCount(0);
      await card(page, "Spring stocktake")
        .getByRole("button", { name: "Spring stocktake", exact: true })
        .click();
      await expect(page.getByTestId("idea-panel")).toBeVisible();
      expect(await seriousViolations(page), "idea").toEqual([]);
      await panel(page).getByRole("button", { name: "Edit" }).click();
      expect(await seriousViolations(page), "idea being changed").toEqual([]);
    });

    test("the Markdown editor of a skill has no serious accessibility problems and no sideways scroll", async ({
      page,
    }) => {
      await openInTheme(page, "/plan/skills", theme);
      await page.waitForLoadState("networkidle");
      await page
        .getByLabel("Instructions")
        .fill(
          "# Voice\n\nSee [the guide](https://example.com).\n\n- [x] `one`\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n> said\n\n```\ncode\n```",
        );
      for (const view of ["Write", "Preview"]) {
        await page.getByRole("tab", { name: view }).click();
        expect(await seriousViolations(page), view).toEqual([]);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          view,
        ).toBe(true);
      }
    });
  });
}
