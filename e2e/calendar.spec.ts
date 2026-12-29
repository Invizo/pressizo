import { expect, test } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { csrfTokensOf, withDb } from "./db";
import { cleanDocs } from "./docs";
import { columnMenu, openTable, seedTable } from "./tables";

type Sql = Parameters<Parameters<typeof withDb>[0]>[0];

/** A day in the month after the current one (so every post is in the future whatever today is), as yyyy-MM-dd. */
function nextMonthDay(n: number): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, n));
  return d.toISOString().slice(0, 10);
}
const monthOf = (day: string) => day.slice(0, 7);

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from social_posts`;
    await sql`delete from social_account_apps`;
    await sql`delete from social_accounts where external_id like 'e2e-%'`;
    await sql`delete from posts where app_slug like 'e2e-%'`;
    await sql`delete from apps where slug like 'e2e-%'`;
    await sql`update members set calendar_hides = '{}'`;
  });
  await cleanDocs();
}

let accounts: { gx: string; sl: string };

async function seedApps(sql: Sql) {
  await sql`insert into apps (slug, name, blog_enabled, social_enabled, in_site) values
    ('e2e-gridora', 'Gridora', true, true, true), ('e2e-stackly', 'Stackly', true, true, true)`;
  const rows = await sql`
    insert into social_accounts (network, target_kind, external_id, name, handle, status)
    values ('x', 'profile', 'e2e-x', 'Gridora on X', '@gridora_e2e', 'connected'),
           ('linkedin', 'company_page', 'e2e-li', 'Stackly on LinkedIn', null, 'connected')
    returning id, network`;
  const gx = rows.find((r) => r.network === "x")!.id as string;
  const sl = rows.find((r) => r.network === "linkedin")!.id as string;
  await sql`insert into social_account_apps (account_id, app_slug) values (${gx}, 'e2e-gridora'), (${sl}, 'e2e-stackly')`;
  accounts = { gx, sl };
}

async function social(sql: Sql, account: string, day: string, time: string, text: string) {
  const [post] = await sql`
    insert into social_posts (main_text, status, scheduled_at, author_name)
    values (${text}, 'queued', (${day}::date + ${time}::time) at time zone 'Europe/Berlin', 'Owner') returning id`;
  await sql`insert into social_deliveries (social_post_id, account_id, status, next_attempt_at)
            values (${post!.id}, ${account}, 'pending', (${day}::date + ${time}::time) at time zone 'Europe/Berlin')`;
  return post!.id as string;
}

async function blog(sql: Sql, app: string, day: string, time: string, title: string) {
  const [row] = await sql`
    insert into posts (app_slug, slug, title, description, date, status, scheduled_at, author_name)
    values (${app}, ${title.toLowerCase().replace(/\W+/g, "-")}, ${title}, 'Desc', ${day}, 'scheduled',
            (${day}::date + ${time}::time) at time zone 'Europe/Berlin', 'Owner') returning id`;
  return row!.id as string;
}

test.beforeEach(async () => {
  await clean();
  await withDb(seedApps);
});
test.afterAll(clean);

// By name: the sidebar's app switcher is also labelled "App: ...".
const appFilter = (page: import("@playwright/test").Page) => page.locator('select[name="app"]');
const url = (day: string, extra = "") => `/calendar?view=month&date=${day}${extra}`;

test("filter the calendar to Gridora: only its blog posts and social posts on its accounts stay", async ({
  page,
}) => {
  const day = nextMonthDay(10);
  await withDb(async (sql) => {
    await social(sql, accounts.gx, day, "09:00", "Gridora social post");
    await social(sql, accounts.sl, day, "12:30", "Stackly social post");
    await blog(sql, "e2e-gridora", nextMonthDay(11), "10:00", "Gridora blog post");
    await blog(sql, "e2e-stackly", nextMonthDay(11), "10:00", "Stackly blog post");
  });
  await page.goto(url(day));
  const items = page.getByTestId("calendar-item");
  await expect(items).toHaveCount(4);
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator("h1")).toHaveText("Calendar");

  // A filter applies as soon as it changes. Until the page has hydrated a change does nothing, so it is repeated.
  await expect(async () => {
    await appFilter(page).selectOption("");
    await appFilter(page).selectOption({ label: "Gridora" });
    await expect(page).toHaveURL(/app=e2e-gridora/, { timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await expect(items).toHaveCount(2);
  const text = (await items.allInnerTexts()).join("\n");
  expect(text).toContain("Gridora social post");
  expect(text).toContain("Gridora blog post");
  expect(text).not.toContain("Stackly");

  // The network filter drops the blog post, which has no network.
  await page.getByLabel("Network:").selectOption({ label: "X" });
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText("Gridora social post");
  // The network is its own mark, with its name for a screen reader.
  await expect(items.first().locator('svg[data-mark="x"]')).toBeVisible();
  await expect(items.first()).toHaveAccessibleName(/^X\s+09:00\s+Gridora social post/);
  await expect(page.getByRole("main").getByRole("link", { name: "Write a post" })).toHaveAttribute(
    "href",
    "/compose",
  );
  await expect(page.getByTestId("calendar-counts")).toHaveText("1 scheduled");

  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(items).toHaveCount(4);
  await expect(page.getByTestId("calendar-counts")).toHaveText("4 scheduled");
  await expect(appFilter(page)).toHaveValue("");
});

test("the period, the filters and the view switch share one row, and the grid starts in the top third", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "a phone stacks the toolbar");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/calendar");
  const middle = async (l: import("@playwright/test").Locator) => {
    const box = (await l.boundingBox())!;
    return box.y + box.height / 2;
  };
  const row = await middle(page.getByTestId("calendar-title"));
  for (const control of [
    page.getByRole("link", { name: "Previous month" }),
    appFilter(page),
    page.getByLabel("Status:"),
    page.getByRole("group", { name: "Calendar view" }),
  ])
    expect(Math.abs((await middle(control)) - row)).toBeLessThan(6);
  expect((await page.getByTestId("calendar-grid").boundingBox())!.y).toBeLessThan(300);

  // Today is marked for screen readers too, once.
  await expect(page.locator('[data-testid="calendar-day"][aria-current="date"]')).toHaveCount(1);
});

test("a busy day shows the first items and +N more, which opens the whole day", async ({ page }) => {
  const day = nextMonthDay(12);
  await withDb(async (sql) => {
    for (const [i, time] of ["08:00", "09:00", "10:00", "11:00", "12:00"].entries())
      await social(sql, accounts.gx, day, time, `Busy day post ${i + 1}`);
  });
  await page.goto(url(day));
  const cell = page.locator(`[data-day="${day}"]`);
  await expect(cell.getByTestId("calendar-item")).toHaveCount(3);
  const more = cell.locator('[data-testid="calendar-more"]:visible');
  await expect(more).toHaveText("+2 more");
  await more.click();
  const list = page.getByTestId("calendar-day-list");
  await expect(list.getByRole("button")).toHaveCount(5);
  await expect(list).toContainText("Busy day post 5");
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);

  // The week view has room for every item.
  await page.goto(`/calendar?view=week&date=${day}`);
  await expect(page.locator(`[data-day="${day}"]`).getByTestId("calendar-item")).toHaveCount(5);
  await expect(page.locator(`[data-day="${day}"]`).getByTestId("calendar-more")).toHaveCount(0);
});

test("an empty period says so in one line above the grid, and moving between months keeps the filters", async ({
  page,
  isMobile,
}) => {
  const note = page.locator('[data-testid="calendar-empty"]:visible');
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto(url(nextMonthDay(10)));
  await expect(note).toContainText("Nothing on the calendar in this period");
  await expect(note).not.toContainText("filter");

  await page.goto(url(nextMonthDay(10), "&app=e2e-gridora"));
  await page.waitForLoadState("networkidle");
  await expect(note).toContainText("filter");
  if (!isMobile) {
    const text = await note.boundingBox();
    const lineHeight = await note.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    expect(text!.height).toBeLessThan(lineHeight * 2);
    const week = await page.locator(`[data-day="${monthOf(nextMonthDay(10))}-01"]:visible`).boundingBox();
    expect(week!.y).toBeGreaterThan(text!.y + text!.height);
    expect(week!.y + week!.height).toBeLessThanOrEqual(900);
  }

  await page.getByRole("link", { name: "Next month" }).click();
  await expect(page).toHaveURL(/app=e2e-gridora/);
  await expect(page).toHaveURL(new RegExp(`date=${monthOf(nextMonthDay(40))}`));
});

for (const theme of THEMES) {
  test(`Calendar has no serious accessibility problems in ${theme} mode and no sideways scroll`, async ({
    page,
  }) => {
    const day = nextMonthDay(14);
    await withDb(async (sql) => {
      await social(sql, accounts.gx, day, "09:00", "A real post");
      await blog(sql, "e2e-gridora", day, "10:00", "A real blog post");
    });
    await openInTheme(page, url(day), theme);
    await expect(page.getByTestId("calendar-item").first()).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

// 17.2: moving a scheduled post

/** The first Tuesday of next month and the Friday after it, as yyyy-MM-dd. */
function tuesdayAndFriday(): { tuesday: string; friday: string } {
  for (let n = 1; n <= 7; n++) {
    const d = nextMonthDay(n);
    if (new Date(`${d}T12:00:00Z`).getUTCDay() === 2) {
      const f = new Date(`${d}T12:00:00Z`);
      f.setUTCDate(f.getUTCDate() + 3);
      return { tuesday: d, friday: f.toISOString().slice(0, 10) };
    }
  }
  throw new Error("no Tuesday in the first week");
}

const whenOf = (id: string) =>
  withDb(async (sql) => {
    const [p] =
      await sql`select to_char(scheduled_at at time zone 'Europe/Berlin', 'YYYY-MM-DD HH24:MI') as at,
      status from social_posts where id = ${id}`;
    const [d] =
      await sql`select to_char(next_attempt_at at time zone 'Europe/Berlin', 'YYYY-MM-DD HH24:MI') as at
      from social_deliveries where social_post_id = ${id}`;
    return { post: p!.at as string, delivery: d!.at as string, status: p!.status as string };
  });

const rescheduledEntries = (id: string) =>
  withDb(
    (sql) =>
      sql`select actor_email from activity_log where action = 'social.rescheduled' and target_id = ${id}::text`,
  );

test("an Editor drags a scheduled post from Tuesday to Friday: same time, saved, logged", async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== "desktop-light",
    "HTML drag and drop is a pointer feature; touch uses the keyboard path",
  );
  const { tuesday, friday } = tuesdayAndFriday();
  const id = await withDb((sql) => social(sql, accounts.gx, tuesday, "09:00", "Tuesday release notes"));
  await page.goto(url(tuesday));
  const item = page.locator(`[data-day="${tuesday}"]:visible`).getByTestId("calendar-item").first();
  await expect(item).toHaveAttribute("draggable", "true");
  await item.dragTo(page.locator(`[data-day="${friday}"]:visible`));
  await expect(page.getByTestId("calendar-notice")).toContainText("Moved to");
  await expect(page.locator(`[data-day="${friday}"]:visible`).getByTestId("calendar-item")).toContainText(
    "Tuesday release notes",
  );
  await expect(page.locator(`[data-day="${tuesday}"]:visible`).getByTestId("calendar-item")).toHaveCount(0);
  expect(await whenOf(id)).toEqual({
    post: `${friday} 09:00`,
    delivery: `${friday} 09:00`,
    status: "queued",
  });
  expect(await rescheduledEntries(id)).toHaveLength(1);
});

test("keyboard: focus the item, press Enter, pick a new date: moved exactly as with dragging", async ({
  page,
}) => {
  const { tuesday, friday } = tuesdayAndFriday();
  const id = await withDb((sql) => social(sql, accounts.gx, tuesday, "09:00", "Keyboard move post"));
  await page.goto(url(tuesday));
  const item = page.locator(`[data-day="${tuesday}"]:visible`).getByTestId("calendar-item").first();
  const date = page.getByTestId("calendar-move-date");
  // Until the page has hydrated, Enter does nothing: repeat focus and Enter until the date field opens.
  await expect(async () => {
    await item.focus();
    await page.keyboard.press("Enter");
    await expect(date).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await date.fill(friday);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("calendar-notice")).toContainText("Moved to");
  await expect(page.locator(`[data-day="${friday}"]:visible`).getByTestId("calendar-item")).toContainText(
    "Keyboard move post",
  );
  expect(await whenOf(id)).toEqual({
    post: `${friday} 09:00`,
    delivery: `${friday} 09:00`,
    status: "queued",
  });
  expect(await rescheduledEntries(id)).toHaveLength(1);
});

test("a move to a time that has passed is refused by the server and nothing changes", async ({ page }) => {
  const { tuesday } = tuesdayAndFriday();
  const id = await withDb((sql) => social(sql, accounts.gx, tuesday, "09:00", "Stays put"));
  await page.goto(url(tuesday));
  const origin = new URL(page.url()).origin;
  let status = 0;
  let body: { error?: string } = {};
  for (const token of await csrfTokensOf("owner@example.com")) {
    const res = await page.request.post(`/api/calendar/social/${id}/move`, {
      data: { day: "2020-01-07" },
      headers: { "x-csrf-token": token, origin },
    });
    status = res.status();
    if (status !== 403) {
      body = (await res.json()) as { error?: string };
      break;
    }
  }
  expect(status).toBe(400);
  expect(body.error).toBe("past_time");
  expect((await whenOf(id)).post).toBe(`${tuesday} 09:00`);
});

test("a Viewer cannot drag: the item is fixed, the dialog says why, and the server refuses a move", async ({
  page,
}, info) => {
  const { tuesday, friday } = tuesdayAndFriday();
  const blogId = await withDb((sql) => blog(sql, "e2e-gridora", tuesday, "09:00", "Viewer sees this"));
  await page.goto("/team/roles");
  const viewerCard = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Viewer" }) });
  await viewerCard.getByRole("button", { name: "Preview as Viewer" }).click();
  await page.waitForURL((u) => u.pathname === "/");
  try {
    await page.goto(url(tuesday));
    // The page may still hold a hidden copy while it streams in, now or a moment later, so what follows asks for the visible day.
    await expect(page.locator(`[data-day="${friday}"]`)).toHaveCount(1);
    const item = page.locator(`[data-day="${tuesday}"]:visible`).getByTestId("calendar-item").first();
    await expect(item).toHaveAttribute("draggable", "false");
    if (info.project.name === "desktop-light") {
      await item.dragTo(page.locator(`[data-day="${friday}"]:visible`));
      await expect(page.locator(`[data-day="${tuesday}"]:visible`).getByTestId("calendar-item")).toHaveCount(
        1,
      );
      await expect(page.locator(`[data-day="${friday}"]:visible`).getByTestId("calendar-item")).toHaveCount(
        0,
      );
    }
    await item.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Your role can see this post but not move it.")).toBeVisible();
    await expect(page.getByTestId("calendar-move-form")).toHaveCount(0);
    await page.keyboard.press("Escape");

    // The server refuses on its own, whatever the page shows. Other specs leave live sessions of the owner behind, and a
    // token of another session is refused before the permission check. So every token is sent, each one must be
    // refused, and the log entry below proves that the page's own session was refused for the missing permission.
    const origin = new URL(page.url()).origin;
    const tokens = await csrfTokensOf("owner@example.com");
    expect(tokens.length).toBeGreaterThan(0);
    for (const token of tokens) {
      const res = await page.request.post(`/api/calendar/blog/${blogId}/move`, {
        data: { day: friday },
        headers: { "x-csrf-token": token, origin },
      });
      expect(res.status()).toBe(403);
    }
    const [row] = await withDb(
      (sql) =>
        sql`select to_char(scheduled_at at time zone 'Europe/Berlin', 'YYYY-MM-DD HH24:MI') as at from posts where id = ${blogId}`,
    );
    expect(row!.at).toBe(`${tuesday} 09:00`);
    const logged = await withDb(
      (sql) =>
        sql`select details from activity_log where action = 'access.refused' and target_label = ${`POST /api/calendar/blog/${blogId}/move`}`,
    );
    expect(logged).toHaveLength(1);
    expect(logged[0]!.details).toMatchObject({ permission: "blog.publish", status: 403 });
  } finally {
    await page.goto("/");
    await page.locator("[data-preview-banner]").getByRole("button", { name: "Exit preview" }).click();
    await page.waitForURL((u) => u.pathname === "/team/roles");
  }
});

// 17.3: create from an empty day

/** The next 23 December that is still ahead, as yyyy-MM-dd (this year until the 22nd, then next year). */
function next23December(): string {
  const now = new Date();
  const year =
    now.getUTCMonth() === 11 && now.getUTCDate() >= 22 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
  return `${year}-12-23`;
}

async function previewAs(page: import("@playwright/test").Page, role: string) {
  await page.goto("/team/roles");
  const card = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: role }) });
  await card.getByRole("button", { name: `Preview as ${role}` }).click();
  await page.waitForURL((u) => u.pathname === "/");
}
async function exitPreview(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.locator("[data-preview-banner]").getByRole("button", { name: "Exit preview" }).click();
  await page.waitForURL((u) => u.pathname === "/team/roles");
}

test("a Social manager chooses Social post on 23 December: the composer opens for that day at the first free slot", async ({
  page,
}) => {
  const day = next23December();
  await withDb(async (sql) => {
    await sql`delete from settings where key = 'schedule.default_slots'`;
    // The 09:00 slot is already held on this account, so the first free slot is 12:30.
    await social(sql, accounts.gx, day, "09:00", "Already at nine");
  });
  await previewAs(page, "Social manager");
  try {
    await page.goto(`/calendar?view=month&date=${day}`);
    await expect(page.locator(`[data-day="${day}"]`)).toHaveCount(1);
    await page.locator(`[data-day="${day}"]`).locator('[data-testid="calendar-add"]:visible').click();
    await expect(page.getByRole("dialog")).toContainText("Add a post on");
    await page.getByRole("link", { name: "Social post" }).click();
    await expect(page).toHaveURL(new RegExp(`/compose\\?day=${day}`));
    await expect(page.locator('[data-testid="when"]:visible')).toContainText("23 Dec, 12:30");
    await expect(page.getByTestId("composer-day-note").first()).toContainText("first free posting time");
  } finally {
    await exitPreview(page);
  }
});

test("an empty day with no held slot opens the composer at the first slot, and a blog post starts with that date", async ({
  page,
}) => {
  const day = next23December();
  await withDb((sql) => sql`delete from settings where key = 'schedule.default_slots'`);
  await page.goto(`/calendar?view=month&date=${day}`);
  await expect(page.locator(`[data-day="${day}"]`)).toHaveCount(1);
  await page.locator(`[data-day="${day}"]`).locator('[data-testid="calendar-add"]:visible').click();
  await page.getByRole("link", { name: "Social post" }).click();
  await expect(page.locator('[data-testid="when"]:visible')).toContainText("23 Dec, 09:00");

  await page.goto(`/calendar?view=month&date=${day}`);
  await expect(page.locator(`[data-day="${day}"]`)).toHaveCount(1);
  await page.locator(`[data-day="${day}"]`).locator('[data-testid="calendar-add"]:visible').click();
  await page.getByRole("button", { name: "Blog post" }).click();
  await page.waitForURL(/\/posts\/[0-9a-f-]{36}/);
  await expect(page.locator("#post-date")).toHaveValue(day);
  await page.locator("#post-title").fill("Calendar started post");
  const stored = () =>
    withDb((sql) => sql`select date::text as date, status from posts where title = 'Calendar started post'`);
  await expect.poll(stored, { timeout: 10_000 }).toEqual([{ date: day, status: "hidden" }]);
});

test("a past day offers no add button", async ({ page }) => {
  await page.goto(`/calendar?view=week&date=2020-01-07`);
  await expect(page.locator('[data-day="2020-01-07"]')).toHaveCount(1);
  await expect(page.getByTestId("calendar-add")).toHaveCount(0);
});

// Rows of tables beside the posts (marketing-menu, 3.8)

/** Waits until no hidden copy of the page is left from streaming, and it answers to clicks. Without an address: again. */
async function visit(page: import("@playwright/test").Page, address = page.url()) {
  await page.goto(address);
  await page.waitForLoadState("networkidle");
}

test("the rows of a table stand beside the posts once somebody shows them, and lead to the row", async ({
  page,
}) => {
  const day = nextMonthDay(12);
  await withDb((sql) => social(sql, accounts.gx, day, "09:00", "A post on that day"));
  const table = await seedTable("Events", { rows: [{ title: "Spring fair", day }, { title: "Some time" }] });
  const rows = page.getByTestId("calendar-item").and(page.locator('[data-kind="row"]'));
  await visit(page, url(day));
  await expect(page.getByTestId("calendar-item")).toHaveCount(1);
  await expect(page.getByRole("checkbox")).toHaveCount(0);

  await openTable(page, table.id);
  await columnMenu(page, "Date", "Show in the Calendar");
  await expect(page.getByText('Next to the posts, on the day in "Date".', { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Open the Calendar", exact: true }).click();
  await page.waitForURL(/\/calendar$/);
  await visit(page, url(day));
  const cell = page.locator(`[data-day="${day}"]:visible`);
  await expect(cell.getByTestId("calendar-item")).toHaveText([/A post on that day/, /Events\s*Spring fair/]);
  await expect(page.getByTestId("calendar-counts")).toHaveText("1 scheduled");

  // Off for this member, also after the page is loaded again.
  const shown = page.getByRole("checkbox", { name: "1 row of tables" });
  await expect(shown).toBeChecked();
  await shown.click();
  await expect(rows).toHaveCount(0);
  await visit(page);
  await expect(shown).not.toBeChecked();
  await expect(page.getByTestId("calendar-item")).toHaveCount(1);
  await shown.click();
  await expect(rows).toHaveCount(1);
  expect(await seriousViolations(page)).toEqual([]);

  // A row belongs to no app, so a filter for one leaves it out.
  await visit(page, url(day, "&app=e2e-gridora"));
  await expect(page.getByTestId("calendar-item")).toHaveCount(1);
  await expect(page.getByRole("checkbox")).toHaveCount(0);

  await visit(page, url(day));
  await rows.click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Events" })).toHaveAttribute(
    "href",
    `/docs/${table.id}`,
  );
  await page.getByRole("link", { name: "Open the row" }).click();
  await page.waitForURL(`**/docs/${await table.rowId("Spring fair")}`);

  await openTable(page, table.id);
  await columnMenu(page, "Date", "Take out of the Calendar");
  await expect(page.getByText("The rows are out of the Calendar", { exact: true })).toBeVisible();
  await visit(page, url(day));
  await expect(page.getByTestId("calendar-item")).toHaveCount(1);
});

test("a row moves to another day in the Calendar, by its date and by dragging, unless it is locked", async ({
  page,
}, info) => {
  const [from, to, last] = [nextMonthDay(12), nextMonthDay(14), nextMonthDay(20)];
  const table = await seedTable("Events", { rows: [{ title: "Spring fair", day: from }] });
  const id = await table.rowId("Spring fair");
  await withDb((sql) => sql`update doc_tables set calendar_column = 'day0000000' where doc_id = ${table.id}`);
  const stored = () =>
    withDb(async (sql) => (await sql`select "values" from docs where id = ${id}`)[0]!.values as object);
  const on = (day: string) => page.locator(`[data-day="${day}"]:visible`).getByTestId("calendar-item");
  await visit(page, url(from));
  await on(from).click();
  await page.getByTestId("calendar-move-date").fill(to);
  await page.getByRole("button", { name: "Move the row" }).click();
  await expect(page.getByTestId("calendar-notice")).toContainText("Moved to");
  await expect(on(to)).toContainText("Spring fair");
  expect(await stored()).toEqual({ day0000000: to });

  if (info.project.name === "desktop-light") {
    await on(to).dragTo(page.locator(`[data-day="${last}"]:visible`));
    await expect(on(last)).toContainText("Spring fair");
    expect(await stored()).toEqual({ day0000000: last });
  }

  await withDb((sql) => sql`update docs set locked_at = now() where id = ${id}`);
  await visit(page);
  await page.locator('[data-kind="row"]').click();
  await expect(page.getByText("This row is locked, so it stays on its day.")).toBeVisible();
  await expect(page.getByTestId("calendar-move-form")).toHaveCount(0);
});
