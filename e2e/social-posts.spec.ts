import { expect, test, type Page } from "@playwright/test";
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

const ids: Record<string, string> = {};

/** One post in each state: a draft, one that waits, one that is due, one that went out and one that X did not take. */
async function seed() {
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled, social_enabled, in_site) values ('e2e-gridora', 'Gridora', false, true, true)`;
    const accounts = await sql`
      insert into social_accounts (network, target_kind, external_id, name, handle, status)
      values ('x', 'profile', 'e2e-x', 'Gridora', '@gridora_e2e', 'connected'),
             ('linkedin', 'company_page', 'e2e-li', 'Gridora Company', null, 'connected')
      returning id, network`;
    for (const a of accounts)
      await sql`insert into social_account_apps (account_id, app_slug) values (${a.id}, 'e2e-gridora')`;
    const on = (network: string) => accounts.find((a) => a.network === network)!.id as string;
    const post = async (
      key: string,
      text: string,
      status: string,
      hours: number | null,
      author = "Owner",
    ) => {
      const [row] = await sql`
        insert into social_posts (main_text, status, scheduled_at, author_name)
        values (${text}, ${status}, ${hours === null ? null : sql`now() + make_interval(hours => ${hours})`}, ${author})
        returning id`;
      ids[key] = row!.id as string;
    };
    const send = (
      key: string,
      network: string,
      status: string,
      url: string | null,
      error: string | null,
    ) => sql`
      insert into social_deliveries (social_post_id, account_id, status, next_attempt_at, remote_url, published_at, last_error)
      values (${ids[key]!}, ${on(network)}, ${status}, now() + interval '2 days', ${url},
              ${url ? sql`now() - interval '1 day'` : null}, ${error})`;
    await post("draft", "Notes for the winter update", "draft", null);
    await post("waiting", "A new guide to shared calendars", "waiting_approval", 72, "Writer");
    await send("waiting", "linkedin", "pending", null, null);
    await post("queued", "Release notes are up for Gridora", "queued", 48);
    await send("queued", "x", "pending", null, null);
    await send("queued", "linkedin", "pending", null, null);
    await post("published", "Invoices can be sent in two languages", "published", -24);
    await send("published", "x", "published", "https://x.example.com/gridora/1", null);
    await send("published", "linkedin", "published", "https://linkedin.example.com/gridora/1", null);
    await post("failed", "We answer your questions on Friday", "partly_failed", -30);
    await send("failed", "linkedin", "published", "https://linkedin.example.com/gridora/2", null);
    await send("failed", "x", "failed", null, "X refused the post: the text is the same as an earlier one.");
  });
}

test.beforeEach(async () => {
  await clean();
  await seed();
});
test.afterAll(clean);

const row = (page: Page, text: string) => page.getByTestId("social-row").filter({ hasText: text });
const tabs = (page: Page) => page.getByRole("navigation", { name: "Social posts by status" });
const act = async (page: Page, text: string, action: string) => {
  await row(page, text)
    .getByRole("button", { name: `Actions for ${text}` })
    .click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
};
const noSideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const statusOf = async (key: string) =>
  (await withDb((sql) => sql`select status from social_posts where id = ${ids[key]!}`))[0]?.status;

test("the list shows where each post went, what is scheduled and what failed", async ({ page }) => {
  await page.goto("/social-posts");
  await expect(page.locator("h1:visible")).toHaveText("Social posts");
  await expect(page.getByTestId("social-row")).toHaveCount(5);
  await expect(tabs(page).getByRole("link")).toHaveText([
    "All5",
    "Drafts1",
    "Waiting for approval1",
    "Scheduled1",
    "Published1",
    "Failed1",
  ]);

  const sent = row(page, "Invoices can be sent in two languages");
  await expect(sent.getByText("Published", { exact: true }).filter({ visible: true })).toHaveCount(1);
  for (const [name, url] of [
    ["View post of Gridora on X", "https://x.example.com/gridora/1"],
    ["View post of Gridora Company on LinkedIn", "https://linkedin.example.com/gridora/1"],
  ] as const)
    await expect(sent.getByRole("link", { name })).toHaveAttribute("href", url);

  const failed = row(page, "We answer your questions on Friday");
  await expect(failed.getByText("Partly failed", { exact: true }).filter({ visible: true })).toHaveCount(1);
  await expect(failed).toContainText(
    "Gridora on X: X refused the post: the text is the same as an earlier one.",
  );
  await expect(failed.getByRole("link", { name: "View post of Gridora Company on LinkedIn" })).toBeVisible();
  await expect(failed.getByRole("link", { name: "View post of Gridora on X" })).toHaveCount(0);
  await expect(row(page, "Notes for the winter update")).toContainText("No account chosen");
});

test("tabs, search and the network filter change the list and the address, and Back undoes them", async ({
  page,
}) => {
  await page.goto("/social-posts");
  await tabs(page)
    .getByRole("link", { name: /^Scheduled/ })
    .click();
  await expect(page).toHaveURL(/\/social-posts\?status=scheduled$/);
  await expect(page.getByTestId("social-row")).toHaveCount(1);
  await expect(page.getByTestId("social-row")).toContainText("Release notes are up for Gridora");
  await page.goBack();
  await expect(page.getByTestId("social-row")).toHaveCount(5);

  await page.getByRole("searchbox", { name: "Search social posts" }).fill("invoices");
  await expect(page).toHaveURL(/q=invoices/);
  await expect(page.getByTestId("social-row")).toHaveCount(1);
  await page.goto("/social-posts?network=x");
  await expect(page.getByTestId("social-row")).toHaveCount(3);
  await page.goto("/social-posts?q=nothing-has-this");
  await expect(page.getByText("No posts match").filter({ visible: true })).toHaveCount(1);
  await page.locator("main").getByRole("link", { name: "Clear filters" }).first().click();
  await expect(page.getByTestId("social-row")).toHaveCount(5);
});

test("a draft opens in Compose, and is deleted only after a question", async ({ page }) => {
  await page.goto("/social-posts?status=draft");
  await row(page, "Notes for the winter update")
    .getByRole("link", { name: "Notes for the winter update" })
    .click();
  await expect(page).toHaveURL(new RegExp(`/compose\\?post=${ids.draft}$`));
  await expect(page.getByRole("textbox", { name: "Post text" })).toHaveValue("Notes for the winter update");

  await page.goto("/social-posts?status=draft");
  await act(page, "Notes for the winter update", "Delete draft");
  const dialog = page.getByRole("dialog", { name: "Delete this draft?" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await statusOf("draft")).toBe("draft");

  await act(page, "Notes for the winter update", "Delete draft");
  await dialog.getByRole("button", { name: "Delete for good" }).click();
  await expect(page.getByText("Draft deleted", { exact: true })).toBeVisible();
  await expect(page.getByText("No drafts", { exact: true })).toBeVisible();
  expect(await statusOf("draft")).toBeUndefined();
});

test("a draft that was queued meanwhile is not deleted, and the question says why", async ({ page }) => {
  await page.goto("/social-posts");
  await act(page, "Notes for the winter update", "Delete draft");
  const dialog = page.getByRole("dialog", { name: "Delete this draft?" });
  await withDb((sql) => sql`update social_posts set status = 'queued' where id = ${ids.draft!}`);
  await dialog.getByRole("button", { name: "Delete for good" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Only drafts can be deleted. This post is already queued or sent.",
  );
  expect(await statusOf("draft")).toBe("queued");
});

test("a scheduled post gets another time and goes back to drafts", async ({ page }) => {
  await page.goto("/social-posts?status=scheduled");
  const before = await withDb((sql) => sql`select scheduled_at from social_posts where id = ${ids.queued!}`);
  await act(page, "Release notes are up for Gridora", "Change time");
  const dialog = page.getByRole("dialog", { name: "Change the time" });
  await expect(dialog.getByLabel(/^New time/)).not.toHaveValue("");
  await dialog.getByRole("button", { name: "Next free posting time" }).click();
  await expect(page.getByText("Time changed", { exact: true })).toBeVisible();
  const after = await withDb((sql) => sql`select scheduled_at from social_posts where id = ${ids.queued!}`);
  expect(after[0]!.scheduled_at).not.toEqual(before[0]!.scheduled_at);

  await act(page, "Release notes are up for Gridora", "Back to drafts and edit");
  await expect(page).toHaveURL(new RegExp(`/compose\\?post=${ids.queued}$`));
  expect(await statusOf("queued")).toBe("draft");
});

test("a waiting post leads the approver to Queue", async ({ page }) => {
  await page.goto("/social-posts?status=waiting");
  await act(page, "A new guide to shared calendars", "Approve in Queue");
  await expect(page.locator("h1:visible")).toHaveText("Queue");
  await expect(page.getByText("A new guide to shared calendars").first()).toBeVisible();
});

test("without a post the page says what to do first", async ({ page }) => {
  await withDb((sql) => sql`delete from social_posts`);
  await page.goto("/social-posts");
  await expect(page.getByText("No social posts yet").filter({ visible: true })).toHaveCount(1);
  await expect(page.locator("main").getByRole("link", { name: "Write a post" })).toHaveAttribute(
    "href",
    "/compose",
  );
});

test("the list, its menu and its questions pass axe in both themes and never scroll the page sideways", async ({
  page,
}) => {
  for (const theme of THEMES) {
    await openInTheme(page, "/social-posts", theme);
    await expect(page.getByTestId("social-row")).toHaveCount(5);
    await page.screenshot({ path: test.info().outputPath(`list-${theme}.png`), fullPage: true });
    expect(await seriousViolations(page)).toEqual([]);
    expect(await noSideways(page)).toBe(true);
    await act(page, "Release notes are up for Gridora", "Change time");
    await expect(page.getByRole("dialog", { name: "Change the time" })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(`time-${theme}.png`) });
    expect(await seriousViolations(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Actions for Release notes are up for Gridora" }),
    ).toBeFocused();
  }
});
