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

const seedDraft = async (text: string, minutesAgo = 0) =>
  (
    await withDb(
      (sql) => sql`insert into social_posts (main_text, status, author_name, updated_at)
                   values (${text}, 'draft', 'Owner', now() - make_interval(mins => ${minutesAgo})) returning id`,
    )
  )[0]!.id as string;

test("a draft without an account can be found, opened in Compose and deleted", async ({ page }) => {
  const id = await seedDraft("Notes for the winter update");
  await seedDraft("An older thought about invoices", 90);
  await page.goto("/queue");
  const drafts = page.getByTestId("drafts");
  await expect(drafts.getByRole("heading", { name: "Drafts" })).toBeVisible();
  const rows = drafts.getByTestId("draft-item");
  await expect(rows).toHaveCount(2);
  // The latest change comes first.
  await expect(rows.nth(0)).toContainText("Notes for the winter update");
  await expect(rows.nth(0)).toContainText("No account chosen");
  await expect(rows.nth(0)).toContainText("by Owner");
  await expect(rows.nth(1)).toContainText("An older thought about invoices");

  await rows.nth(0).getByRole("link", { name: "Open draft" }).click();
  await expect(page).toHaveURL(new RegExp(`/compose\\?post=${id}$`));
  await expect(page.getByRole("textbox", { name: "Post text" })).toHaveValue("Notes for the winter update");

  await page.goto("/queue");
  const row = rows.filter({ hasText: "Notes for the winter update" });
  await row.getByRole("button", { name: "Delete draft" }).click();
  await expect(row).toContainText("Delete this draft for good?");
  await expect(row.getByRole("button", { name: "Keep draft" })).toBeFocused();
  await row.getByRole("button", { name: "Keep draft" }).click();
  await expect(row.getByRole("button", { name: "Delete draft" })).toBeFocused();
  expect(await withDb((sql) => sql`select id from social_posts where id = ${id}`)).toHaveLength(1);

  await row.getByRole("button", { name: "Delete draft" }).click();
  await row.getByRole("button", { name: "Delete for good" }).click();
  await expect(drafts.getByTestId("drafts-notice")).toHaveText("Draft deleted.");
  await expect(rows).toHaveCount(1);
  await expect(drafts.getByRole("heading", { name: "Drafts" })).toBeFocused();
  expect(await withDb((sql) => sql`select id from social_posts where id = ${id}`)).toHaveLength(0);
});

test("a draft that was queued meanwhile is not deleted, and the page says why", async ({ page }) => {
  const id = await seedDraft("Sent from another window");
  await page.goto("/queue");
  const drafts = page.getByTestId("drafts");
  const row = drafts.getByTestId("draft-item").filter({ hasText: "Sent from another window" });
  await row.getByRole("button", { name: "Delete draft" }).click();
  await withDb((sql) => sql`update social_posts set status = 'queued' where id = ${id}`);
  await row.getByRole("button", { name: "Delete for good" }).click();
  await expect(drafts.getByTestId("drafts-notice")).toHaveText(
    "Only drafts can be deleted. This post is already queued or sent.",
  );
  expect(await withDb((sql) => sql`select id from social_posts where id = ${id}`)).toHaveLength(1);
});

test("without drafts the list says so, and a post moved back to drafts appears in it", async ({ page }) => {
  await page.goto("/queue");
  const drafts = page.getByTestId("drafts");
  await expect(drafts).toContainText("There are no drafts.");
  await expect(drafts.getByRole("link", { name: "Write a post" })).toHaveAttribute("href", "/compose");

  await page
    .getByTestId("queue-x")
    .getByTestId("queue-item")
    .getByRole("button", { name: "Back to drafts" })
    .click();
  await expect(page.getByTestId("queue-notice")).toContainText("Moved back to drafts.");
  await expect(page.getByTestId("queue-item")).toHaveCount(0);
  const row = drafts.getByTestId("draft-item");
  await expect(row).toContainText("Release notes are up for Gridora");
  await expect(row).toContainText("X: Gridora on X");
  await expect(row).toContainText("LinkedIn: Gridora on LinkedIn");
});

for (const theme of THEMES) {
  test(`Queue has no serious accessibility problems in ${theme} mode`, async ({ page }) => {
    await seedDraft("Notes for the winter update");
    await openInTheme(page, "/queue", theme);
    await expect(page.getByTestId("queue-x")).toBeVisible();
    const draft = page.getByTestId("draft-item");
    await expect(draft).toHaveCount(1);
    expect(await seriousViolations(page)).toEqual([]);
    await draft.getByRole("button", { name: "Delete draft" }).click();
    await expect(draft).toContainText("Delete this draft for good?");
    // The click scrolls the page on phones. Buttons half under the sticky top bar count as too small to tap.
    await page.evaluate(() => window.scrollTo(0, 0));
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
