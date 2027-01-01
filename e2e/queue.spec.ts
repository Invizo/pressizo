import { expect, test } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from social_posts`;
    await sql`delete from social_account_apps`;
    await sql`delete from social_accounts where external_id like 'e2e-%'`;
    await sql`delete from apps where slug like 'e2e-%'`;
  });
}

test.beforeEach(async () => {
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled, social_enabled, in_site) values ('e2e-gridora', 'Gridora', false, true, true)`;
    const rows = await sql`
      insert into social_accounts (network, target_kind, external_id, name, handle, status)
      values ('x', 'profile', 'e2e-x', 'Gridora on X', '@gridora_e2e', 'connected'),
             ('linkedin', 'company_page', 'e2e-li', 'Gridora on LinkedIn', null, 'connected')
      returning id, network`;
    for (const r of rows)
      await sql`insert into social_account_apps (account_id, app_slug) values (${r.id}, 'e2e-gridora')`;
    const [post] = await sql`
      insert into social_posts (main_text, status, scheduled_at, author_name)
      values ('Release notes are up for Gridora', 'queued', now() + interval '2 days', 'Owner') returning id`;
    for (const r of rows)
      await sql`insert into social_deliveries (social_post_id, account_id, status, next_attempt_at)
                values (${post!.id}, ${r.id}, 'pending', now() + interval '2 days')`;
  });
});
test.afterAll(clean);

const statuses = async () =>
  (
    await withDb(
      (
        sql,
      ) => sql`select a.network, d.status from social_deliveries d join social_accounts a on a.id = d.account_id
                 where a.external_id like 'e2e-%'`,
    )
  )
    .map((r) => ({ network: r.network as string, status: r.status as string }))
    .sort((a, b) => a.network.localeCompare(b.network));

test("a Social manager pauses the X queue: it shows Paused, only X is held, and resuming starts it again", async ({
  page,
}) => {
  await page.goto("/queue");
  await expect(page.locator("h1")).toHaveText("Queue");
  const x = page.getByTestId("queue-x");
  await expect(x.getByTestId("queue-item")).toContainText("Release notes are up for Gridora");
  await expect(x.getByText("Paused", { exact: true })).toHaveCount(0);

  await x.getByRole("button", { name: "Pause queue: Gridora on X" }).click();
  await expect(page.getByTestId("queue-notice")).toContainText("Gridora on X on X is paused.");
  await expect(x.getByText("Paused", { exact: true }).first()).toBeVisible();
  await expect(x.getByRole("button", { name: "Resume queue: Gridora on X" })).toBeVisible();
  expect(await statuses()).toEqual([
    { network: "linkedin", status: "pending" },
    { network: "x", status: "paused" },
  ]);
  // The LinkedIn queue is untouched.
  await expect(page.getByTestId("queue-linkedin").getByText("Paused", { exact: true })).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId("queue-x").getByText("Paused", { exact: true }).first()).toBeVisible();

  await page.getByTestId("queue-x").getByRole("button", { name: "Resume queue: Gridora on X" }).click();
  await expect(page.getByTestId("queue-notice")).toContainText("Gridora on X on X is running again.");
  expect(await statuses()).toEqual([
    { network: "linkedin", status: "pending" },
    { network: "x", status: "pending" },
  ]);
});

test("change a post's time and send it back to drafts from the queue", async ({ page }) => {
  await page.goto("/queue");
  const item = page.getByTestId("queue-x").getByTestId("queue-item");
  await item.getByRole("button", { name: "Change time" }).click();
  await item.getByRole("button", { name: "Next free slot" }).click();
  await expect(page.getByTestId("queue-notice")).toContainText("Time changed.");
  await page
    .getByTestId("queue-x")
    .getByTestId("queue-item")
    .getByRole("button", { name: "Back to drafts" })
    .click();
  await expect(page.getByTestId("queue-notice")).toContainText("Moved back to drafts.");
  await expect(page.getByTestId("queue-item")).toHaveCount(0);
  expect((await withDb((sql) => sql`select status from social_posts`)).map((r) => r.status)).toEqual([
    "draft",
  ]);
});

for (const theme of THEMES) {
  test(`Queue has no serious accessibility problems in ${theme} mode`, async ({ page }) => {
    await openInTheme(page, "/queue", theme);
    await expect(page.getByTestId("queue-x")).toBeVisible();
    // Drafts have their own tab in the list of social posts, and the way there stands at the top.
    await expect(page.locator("main").getByRole("link", { name: "Social posts" })).toHaveAttribute(
      "href",
      "/social-posts",
    );
    expect(await seriousViolations(page)).toEqual([]);
  });
}

test("the person who approves a post sees its first comment as well", async ({ page }) => {
  await withDb(
    (sql) =>
      sql`update social_posts set status = 'waiting_approval', first_comment = 'Read them on our blog'`,
  );
  await page.goto("/queue");
  const text = page.getByText("First comment: Read them on our blog");
  await expect(text).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});
