import { expect, test, type Locator, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from social_posts`;
    await sql`delete from social_accounts where external_id like 'e2e-%'`;
    await sql`delete from posts where app_slug like 'e2e-%'`;
    await sql`delete from apps where slug like 'e2e-%'`;
  });
}

/** The numbers are streamed: for a moment they exist twice, once on their way to their place. */
async function openHome(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByTestId("analytics")).toHaveCount(1);
}

test.beforeEach(clean);
test.afterAll(clean);

async function seed() {
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled, social_enabled, in_site) values ('e2e-gridora', 'Gridora', false, true, true)`;
    const [x] = await sql`
      insert into social_accounts (network, target_kind, external_id, name, handle, status)
      values ('x', 'profile', 'e2e-x', 'Gridora on X', '@gridora_e2e', 'connected') returning id`;
    const [b] = await sql`
      insert into social_accounts (network, target_kind, external_id, name, handle, status)
      values ('bluesky', 'account', 'e2e-bsky', 'Gridora on Bluesky', 'gridora.example.com', 'connected') returning id`;
    for (const a of [x!, b!])
      await sql`insert into social_account_apps (account_id, app_slug) values (${a.id}, 'e2e-gridora')`;
    for (const [acct, text, likes, impressions] of [
      [x!.id, "Release notes are up for Gridora", 12, 900],
      [b!.id, "Bulk edit prices from Airtable", 5, null],
    ] as const) {
      const [p] = await sql`
        insert into social_posts (main_text, status, scheduled_at, author_name)
        values (${text}, 'published', now() - interval '2 days', 'Owner') returning id`;
      const [d] = await sql`
        insert into social_deliveries (social_post_id, account_id, status, published_at, remote_id)
        values (${p!.id}, ${acct}, 'published', now() - interval '2 days', ${"e2e-" + text.slice(0, 5)}) returning id`;
      const metrics = impressions
        ? { values: { like_count: likes, impression_count: impressions } }
        : { values: { likeCount: likes, repostCount: 1 } };
      await sql`insert into metric_snapshots (delivery_id, "window", metrics) values (${d!.id}, '24h', ${sql.json(metrics)})`;
    }
    await sql`insert into follower_snapshots (account_id, day, followers) values
      (${x!.id}, (now() - interval '2 days')::date, 100), (${x!.id}, (now() - interval '1 day')::date, 104)`;
  });
}

test("with nothing published, the analytics areas explain what will appear and show no figures", async ({
  page,
}) => {
  await openHome(page, "/");
  await expect(page.locator("h1")).toHaveText("Home");
  await expect(page.getByTestId("attention-empty").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "No social posts published in this period" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No follower counts yet" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Blog traffic is not connected" })).toBeVisible();
  const settings = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_WEB_ANALYTICS_SITE_TAG"];
  const traffic = page.getByRole("region", { name: "Blog traffic" });
  for (const name of settings) await expect(traffic.getByText(name)).toBeHidden();
  await traffic.getByText("Setup steps").focus();
  await page.keyboard.press("Enter");
  for (const name of settings) await expect(traffic.getByText(name)).toBeVisible();
  await expect(page.getByTestId("top-posts")).toHaveCount(0);
});

test("with published posts the tiles, network totals and top posts show real numbers, and Bluesky says it gives no impressions", async ({
  page,
}) => {
  await seed();
  await openHome(page, "/?days=30&app=e2e-gridora");
  const tiles = page.getByTestId("tile-value");
  await expect(tiles.nth(1)).toHaveText("2");
  const top = page.getByTestId("top-posts");
  await expect(top.getByRole("listitem").first()).toContainText("Release notes are up for Gridora");
  await expect(page.getByRole("cell", { name: "Not provided by Bluesky" })).toBeVisible();
  await expect(page.getByTestId("chart-updated").first()).toContainText(/Updated|No readings yet/);
});

test("each chart has Show as table: the keyboard opens it and the table holds the same numbers", async ({
  page,
}) => {
  await seed();
  await openHome(page, "/?days=30");
  await page.waitForLoadState("networkidle");
  const card = page.getByRole("region", { name: "Posts by channel", exact: true });
  const toggle = card.locator("button[aria-pressed]");
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toHaveText("Show as chart");
  const table = page.getByRole("table", { name: /Posts by channel/ });
  await expect(table).toBeVisible();
  await expect(table.getByRole("cell", { name: "X", exact: true })).toBeVisible();
  const region = page.getByRole("region", { name: /Posts by channel, last 30 days/ });
  await region.focus();
  await expect(region).toBeFocused();
});

test("the arrow keys and the pointer read a day of a chart, and its names switch lines off and on", async ({
  page,
  isMobile,
}) => {
  await seed();
  await openHome(page, "/?days=7");
  await page.waitForLoadState("networkidle");
  const card = page.getByRole("region", { name: "Engagement", exact: true });
  const day = card.getByRole("slider", { name: "Day in Engagement" });
  const box = card.getByTestId("chart-day");
  await expect(box).toBeHidden();
  await day.focus();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(day).toHaveAttribute("aria-valuetext", /Bluesky 6, X 12$/);
  await expect(box).toContainText("12");
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();

  await card.getByRole("button", { name: "Bluesky" }).click();
  await expect(card.getByRole("button", { name: "Bluesky" })).toHaveAttribute("aria-pressed", "false");
  await expect(card.locator("path[data-channel]")).toHaveCount(1);
  // The last line cannot go: switching it off brings all of them back.
  await card.getByRole("button", { name: "X", exact: true }).click();
  await expect(card.locator("path[data-channel]")).toHaveCount(2);

  if (!isMobile) {
    await day.hover({ position: { x: 1, y: 40 } });
    await expect(box).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(box).toBeHidden();
  }
});

test("period and app apply at once, live in the address, name the days they mean and can be cleared", async ({
  page,
}) => {
  await seed();
  await openHome(page, "/");
  await page.waitForLoadState("networkidle");
  const range = page.getByTestId("home-range");
  await expect(range).toContainText(/^\d+ \w{3}.* to \d+ \w{3} \d{4}, compared with /);
  const before = await range.textContent();
  await expect(page.getByRole("link", { name: "Clear filters" })).toHaveCount(0);
  await page.getByRole("navigation", { name: "Period" }).getByRole("link", { name: "7 days" }).click();
  await expect(page).toHaveURL(/days=7/);
  await expect(range).not.toHaveText(before!);
  await page.locator('select[name="app"]:visible').selectOption({ label: "Gridora" });
  await expect(page).toHaveURL(/days=7&app=e2e-gridora/);
  await expect(page.getByRole("region", { name: "Posts by app", exact: true })).toHaveCount(0);
  const published = page.getByRole("link", { name: "View published" });
  await expect(published).toHaveAttribute("href", "/calendar?status=published&app=e2e-gridora");
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/\?days=30$/);
  await expect(range).toHaveText(before!);
  await published.click();
  await expect(page).toHaveURL(/\/calendar\?status=published$/);
});

test("Home fits a 390 px screen without sideways scrolling", async ({ page }) => {
  await seed();
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page, "/?days=90");
  await expect(page.getByTestId("analytics")).toBeVisible();
  const [scroll, width] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ]);
  expect(scroll).toBeLessThanOrEqual(width);
});

for (const theme of THEMES) {
  test(`Home with data has no serious accessibility problems in ${theme} mode, charts and tables`, async ({
    page,
  }) => {
    await seed();
    await openInTheme(page, "/?days=30", theme);
    await expect(page.getByTestId("analytics")).toHaveCount(1);
    expect(await seriousViolations(page)).toEqual([]);
    const toggles = await page.getByRole("button", { name: "Show as table" }).count();
    for (let i = 0; i < toggles; i++)
      await page.getByRole("button", { name: "Show as table" }).first().click();
    expect(await seriousViolations(page)).toEqual([]);
  });
}

test("the app filter looks the same on Home and on Posts", async ({ page }) => {
  const lookOf = (filter: Locator) =>
    filter.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        height: el.getBoundingClientRect().height,
        border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
        radius: style.borderTopLeftRadius,
        text: `${style.fontSize} ${style.color}`,
      };
    });
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled, in_site) values ('e2e-blog', 'Blog app', true, true)`;
    // Posts shows its filters once there is a post to filter.
    await sql`insert into posts (app_slug, slug, title, date) values ('e2e-blog', 'one', 'One', '2027-01-01')`;
  });
  await openHome(page, "/");
  const home = await lookOf(page.locator('select[name="app"]:visible'));
  await page.goto("/posts");
  const posts = page.locator('select[name="app"]:visible');
  expect(await lookOf(posts)).toEqual(home);
  await expect(posts).toHaveCSS("appearance", "none");
  await expect(posts).toHaveCSS("background-image", /^url\("data:image\/svg\+xml/);
});
