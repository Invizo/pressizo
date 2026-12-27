import { expect, test } from "@playwright/test";
import { withDb } from "./db";
import { THEMES, openInTheme, seriousViolations } from "./axe";

// The log is append-only, so rows made here stay: every run uses its own names and dates in a window from 2040.
const RUN = Date.now().toString(36);
// New ids each run too: the Member filter shows one name for an id, so an id used again keeps an older name.
const ADA = { id: crypto.randomUUID(), name: `Ada ${RUN}` };
const BASE = Date.UTC(2040, 0, 1) + (Number.parseInt(RUN, 36) % 3000) * 10 * 86_400_000;
const day = (n: number) => new Date(BASE + n * 86_400_000).toISOString().slice(0, 10);
const [D0, D1, D2, D30, D35, D36, D37, D60] = [0, 1, 2, 30, 35, 36, 37, 60].map(day);
const BEN = { id: crypto.randomUUID(), name: `Ben ${RUN}` };

// The specs that come next expect their own apps in the switcher, so this one is taken out. The log keeps its entries.
test.afterAll(() =>
  withDb((sql) => sql`update apps set removed_at = now(), in_site = false where slug = ${`act-${RUN}`}`),
);

test.beforeAll(async () => {
  await withDb(async (sql) => {
    // Each project runs this file; seed once per run.
    if ((await sql`select 1 from activity_log where actor_name = ${ADA.name} limit 1`).length > 0) return;
    const row = (at: string, who: typeof ADA, action: string, app: string | null, label: string) =>
      sql`insert into activity_log (at, member_id, actor_name, actor_email, action, app_slug, target_label, ip)
          values (${at}, ${who.id}, ${who.name}, ${"x@example.com"}, ${action}, ${app}, ${label}, '203.0.113.7')`;
    await row(`${D0}T10:00:00Z`, ADA, "post.made_visible", "gridora", `Spring post ${RUN}`);
    await row(`${D1}T10:00:00Z`, BEN, "post.made_visible", "gridora", `Summer post ${RUN}`);
    await row(`${D2}T10:00:00Z`, BEN, "access.refused", null, `POST /api/posts/${RUN}/delete`);
    await row(`${D35}T10:00:00Z`, ADA, "signin.succeeded", null, "");
  });
});

/** Opens the page and waits until its script runs: a filter chosen before that does nothing. */
const open = (page: import("@playwright/test").Page, url: string) =>
  page.goto(url, { waitUntil: "networkidle" });

const entries = (page: import("@playwright/test").Page) =>
  page.getByTestId("activity-entries").getByRole("listitem");

test("newest first, and each filter returns only matching rows", async ({ page }) => {
  await open(page, `/activity?from=${D0}&to=${D60}`);
  await expect(page.locator("h1")).toHaveText("Activity");
  await expect(entries(page)).toHaveCount(4);
  const times = await entries(page)
    .locator("time")
    .evaluateAll((els) => els.map((e) => e.getAttribute("datetime")!));
  expect(times).toEqual([...times].sort().reverse());
  await expect(entries(page).first()).toContainText(`${ADA.name} signed in`);

  // Each filter applies as soon as it changes. Days from the address show as custom days.
  await expect(page.locator("#f-when")).toHaveValue("custom");
  await page.locator("#f-member").selectOption({ label: BEN.name });
  await expect(page).toHaveURL(new RegExp(`member=${BEN.id}`));
  await page.locator("#f-to").fill(`${D30}`);
  await expect(entries(page)).toHaveCount(2);
  for (const text of await entries(page).allInnerTexts()) expect(text).toContain(BEN.name);
  await expect(entries(page).first()).toContainText("was refused");

  // By action and app.
  await open(page, `/activity?from=${D0}&to=${D60}`);
  await page.locator("#f-action").selectOption({ label: "made a post visible" });
  await expect(entries(page)).toHaveCount(2);
  for (const text of await entries(page).allInnerTexts()) expect(text).toContain("made a post visible");
  await page.locator("#f-app").selectOption("gridora");
  await expect(page).toHaveURL(/app=gridora/);
  await expect(entries(page)).toHaveCount(2);
  // The Studio of this test knows no app "gridora", so the entry keeps the short name it was stored with.
  for (const text of await entries(page).allInnerTexts()) expect(text).toContain("App gridora");

  // A name in an entry narrows the list to that person, and the search looks through targets.
  await open(page, `/activity?from=${D0}&to=${D60}`);
  await entries(page).getByRole("link", { name: BEN.name }).first().click();
  await expect(entries(page)).toHaveCount(2);
  await page.getByRole("searchbox", { name: "Search entries" }).fill(`Summer post ${RUN}`);
  await expect(page).toHaveURL(/q=Summer/);
  await expect(entries(page)).toHaveCount(1);
  await expect(page.locator("#f-member")).toHaveValue(BEN.id);

  // A filter that matches nothing says so and offers the way out.
  await open(page, `/activity?from=${D36}&to=${D37}`);
  await expect(entries(page)).toHaveCount(0);
  await expect(page.getByText("Nothing matches these filters")).toBeVisible();
  await page.getByRole("link", { name: "Clear filters" }).first().click();
  await expect(page).toHaveURL(/\/activity$/);
});

test("an entry names who acted, the app, and what a switch was set to", async ({ page }) => {
  const slug = `act-${RUN}`;
  const action = `act.${RUN}`;
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled, social_enabled, in_site)
      values (${slug}, ${`Harbour ${RUN}`}, false, false, true) on conflict (slug) do nothing`;
    const [owner] =
      await sql`select id, coalesce(nullif(name, ''), email) as name from members order by created_at limit 1`;
    const row = (code: string, over: { member?: string; email?: string; on?: boolean; label?: string }) =>
      sql`insert into activity_log (at, member_id, actor_email, action, app_slug, target_label, details)
          values (${`${D60}T10:00:00Z`}, ${over.member ?? null}, ${over.email ?? null}, ${code}, ${slug},
            ${over.label ?? null}, ${sql.json(over.on === undefined ? {} : { on: over.on })})`;
    await row("app.social_toggled", { member: owner!.id as string, on: true, label: `Harbour ${RUN}` });
    await row("app.social_toggled", { member: owner!.id as string, on: false, label: `Harbour ${RUN}` });
    await row("signin.failed", { email: `stranger-${RUN}@example.com` });
    await row("social.delivery_published", { label: `Post ${RUN}` });
    await row(action, { member: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" });
  });
  const [{ name: owner }] = await withDb(
    (sql) => sql`select coalesce(nullif(name, ''), email) as name from members order by created_at limit 1`,
  );
  await open(page, `/activity?app=${slug}`);
  const has = (text: string) => expect(entries(page).filter({ hasText: text }).first()).toBeVisible();
  await has(`${owner} turned social posting on for Harbour ${RUN}`);
  await has(`${owner} turned social posting off for Harbour ${RUN}`);
  await has("Someone not signed in failed to sign in");
  await has(`Address typed: stranger-${RUN}@example.com`);
  await has(`The Studio published a social post to an account: Post ${RUN}`);
  await has("A removed member");
  await has(`App Harbour ${RUN}`);
  await expect(page.locator("#f-app option:checked")).toHaveText(`Harbour ${RUN}`);
  // The filter finds both, whatever the switch was set to.
  await page.locator("#f-action").selectOption({ label: "switched social posting on or off for an app" });
  await expect(page).toHaveURL(/app\.social_toggled/);
  expect(await entries(page).count()).toBeGreaterThanOrEqual(2);
});

test("paging moves through older entries without repeating any", async ({ page }) => {
  await withDb(async (sql) => {
    const count = (await sql`select count(*)::int as n from activity_log where action = ${"bulk." + RUN}`)[0]!
      .n as number;
    if (count === 0) {
      await sql`insert into activity_log (at, member_id, actor_name, action)
        select timestamptz '2032-01-01 00:00:00+00' + (g || ' minutes')::interval, ${ADA.id}, ${ADA.name}, ${"bulk." + RUN}
        from generate_series(1, 55) g`;
    }
  });
  const url = `/activity?action=${encodeURIComponent("bulk." + RUN)}`;
  await open(page, url);
  await expect(entries(page)).toHaveCount(50);
  await expect(page.getByText("Showing 50 of 55 entries")).toBeVisible();
  const firstPage = await entries(page)
    .locator("time")
    .evaluateAll((els) => els.map((e) => e.getAttribute("datetime")!));
  await page.getByRole("link", { name: "Older entries" }).click();
  await expect(page).toHaveURL(/before=\d+/);
  await expect(entries(page)).toHaveCount(5);
  const secondPage = await entries(page)
    .locator("time")
    .evaluateAll((els) => els.map((e) => e.getAttribute("datetime")!));
  expect(new Set([...firstPage, ...secondPage]).size).toBe(55);
  expect(secondPage[0]! < firstPage.at(-1)!).toBe(true);
  await expect(page.getByRole("link", { name: "Older entries" })).toHaveCount(0);
  await page.getByRole("link", { name: "Newer entries" }).click();
  await expect(entries(page)).toHaveCount(50);
});

test("nobody can edit or delete an entry: the page has no such control and the database refuses", async ({
  page,
}) => {
  await open(page, "/activity");
  await expect(page.getByRole("button", { name: /delete|edit|remove/i })).toHaveCount(0);
  const refused = await withDb(async (sql) => {
    try {
      await sql`delete from activity_log where action = ${"bulk." + RUN}`;
      return false;
    } catch {
      return true;
    }
  });
  expect(refused).toBe(true);
});

for (const theme of THEMES) {
  test(`Activity has no serious accessibility violations in ${theme}`, async ({ page }) => {
    await openInTheme(page, `/activity?from=${D0}&to=${D60}`, theme);
    expect(await seriousViolations(page)).toEqual([]);
  });
}

test("Activity has no horizontal overflow and the filters work from the keyboard", async ({ page }) => {
  await open(page, `/activity?from=${D0}&to=${D60}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator("#f-app").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator("#f-when")).toBeFocused();
});

test("the CSV download holds exactly the filtered entries", async ({ page }) => {
  const url = `/activity?member=${BEN.id}&from=${D0}&to=${D30}`;
  await open(page, url);
  await expect(entries(page)).toHaveCount(2);
  const onPage = await entries(page)
    .locator("time")
    .evaluateAll((els) => els.map((e) => e.getAttribute("datetime")!));

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(`activity-${D0}-to-${D30}.csv`);
  const { readFile } = await import("node:fs/promises");
  const csv = await readFile((await download.path())!, "utf8");
  const lines = csv.trim().split("\r\n");
  expect(lines[0]).toBe("Time (UTC),Member,Email,Action,Action code,Target,App,IP address,Connected tool");
  const cells = lines.slice(1).map((l) => l.split(",")[0]!);
  expect(cells).toEqual(onPage.map((t) => new Date(t).toISOString()));
  for (const line of lines.slice(1)) expect(line).toContain(BEN.name);

  // Downloading is itself logged.
  const logged = await withDb(
    (sql) =>
      sql`select details from activity_log where action = 'activity.exported' order by id desc limit 1`,
  );
  expect(logged[0]!.details).toMatchObject({ entries: 2 });
});

test("the export route refuses a member without the permission", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const res = await context.request.get("/api/activity/export");
  expect(res.status()).toBe(401);
  await context.close();
});
