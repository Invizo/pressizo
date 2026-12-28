import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { tinyMp4 } from "../packages/core/src/media/testing";
import { mockControl } from "../tools/mock-servers/src/client";
import { seriousViolations } from "./axe";
import { chooseTime, openTab } from "./composer";
import { withDb } from "./db";
import { connectAndApprove } from "./github";
import { markdownMode, openSnippet } from "./post-body";
import { clearMail, readCode, readMail } from "./signin-helpers";

// Task 20.2: one story, run in four projects (1280 and 390 px, light and dark). Everything is real except the
// outside world: the mock GitHub, the mock networks and the worker that publishes.
// Needs the Docker test stack (web, worker and mocks wired together); see compose.test.yaml.
const MOCK = process.env.E2E_GITHUB_MOCK_URL;
test.use({ actionTimeout: 20_000 });
test.skip(!MOCK, "set E2E_GITHUB_MOCK_URL to the mock servers the web app talks to");

const WRITER = "story-writer@example.com";
const SOCIAL = "story-social@example.com";
const PEOPLE = [WRITER, SOCIAL];
const BLOG_PATH = "src/content/blog/gridora/story-stock-sync.md";
const NETWORKS = ["X", "LinkedIn", "Facebook", "Instagram", "YouTube"] as const;

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from social_deliveries`;
    await sql`delete from social_posts`;
    await sql`delete from metric_snapshots`;
    await sql`delete from follower_snapshots`;
    await sql`delete from social_account_apps`;
    await sql`delete from pending_connections`;
    await sql`delete from oauth_states`;
    await sql`delete from social_accounts`;
    await sql`delete from post_revisions`;
    await sql`delete from posts`;
    await sql`delete from media`;
    await sql`delete from repo_connection`;
    await sql`delete from github_installations`;
    await sql`delete from apps`;
    await sql`delete from settings where key like 'github.%'`;
    await sql`delete from notifications where member_id in (select id from members where email = any(${PEOPLE}))`;
    await sql`delete from sessions where member_id in (select id from members where email = any(${PEOPLE}))`;
    await sql`delete from verifications where split_part(identifier, '-otp-', 2) = any(${PEOPLE})`;
    await sql`delete from sign_in_attempts where email = any(${PEOPLE})`;
    await sql`delete from invites where email = any(${PEOPLE})`;
    await sql`delete from members where email = any(${PEOPLE})`;
  });
}

test.beforeEach(async () => {
  await mockControl(MOCK!).reset();
  await clean();
});
test.afterAll(clean);

/** The current project's width and theme, so every extra browser the story opens looks like the Owner's. */
async function fresh(browser: Browser, baseURL: string | undefined, page: Page) {
  const { colorScheme, hasTouch } = test.info().project.use;
  const context = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    viewport: page.viewportSize() ?? { width: 1280, height: 800 },
    colorScheme: colorScheme ?? "light",
    hasTouch: hasTouch ?? false,
  });
  return { context, page: await context.newPage() };
}

/** Opens the emailed invite, enters the code that was mailed and lands on Home. */
async function acceptInvite(context: BrowserContext, page: Page, address: string) {
  const mail = await readMail(address, "invited");
  const link = mail.match(/https?:\/\/\S+\/invite\/[A-Za-z0-9_-]+/)![0];
  await page.goto(new URL(link).pathname);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.getByLabel("6-digit code").fill(await readCode(address));
  await page.getByRole("button", { name: "Join the team" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.locator("h1:visible")).toBeVisible();
  void context;
}

/** The workspace time zone's wall clock, as a datetime-local value, `minutes` from now. */
const localIn = (minutes: number) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Berlin",
    dateStyle: "short",
    timeStyle: "short",
  })
    .format(new Date(Date.now() + minutes * 60_000))
    .replace(" ", "T");

const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

/** Every screen the story passes through must pass axe and fit the width. */
async function screenIsClean(page: Page) {
  // From the top: a button half under the sticky header counts as too small to axe, wherever the last click scrolled to.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page).toHaveTitle(/.+/);
  // From the top: a button scrolled halfway under the fixed header counts as a target that is too small.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)));
  expect(await seriousViolations(page)).toEqual([]);
  await noSideways(page);
}

test("Owner, Writer and Social manager take a post from draft to published", async ({
  page: owner,
  browser,
  baseURL,
}) => {
  test.setTimeout(420_000);
  const people: BrowserContext[] = [];
  const accountTotal = async () =>
    (await withDb((sql) => sql`select count(*)::int as n from social_accounts`))[0]!.n as number;

  await test.step("the Owner connects the mock GitHub and turns Gridora on", async () => {
    await owner.goto("/integrations");
    await connectAndApprove(owner);
    await owner.getByRole("button", { name: "Connect this repository" }).click();
    await expect(owner.getByTestId("github-status")).toHaveText("Connected");
    const row = owner.getByTestId("app-list").getByRole("listitem").filter({ hasText: "Gridora" });
    await row.getByLabel("Blog").check();
    await expect(owner.getByText("Blog is on for Gridora.", { exact: true })).toBeVisible();
    await row.getByLabel("Social").check();
    await expect(owner.getByText("Social is on for Gridora.", { exact: true })).toBeVisible();
    // One message at a time: on a phone they would cover the switches of the next apps.
    await expect(owner.getByRole("button", { name: "Dismiss" })).toHaveCount(1);
    await owner.getByRole("button", { name: "Dismiss" }).click();
    await screenIsClean(owner);
  });

  await test.step("the Owner invites a Writer and a Social manager", async () => {
    await owner.goto("/team");
    for (const [address, role] of [
      [WRITER, "Writer"],
      [SOCIAL, "Social manager"],
    ] as const) {
      await clearMail(address);
      await owner.getByRole("button", { name: "Invite someone" }).click();
      const dialog = owner.getByRole("dialog");
      await dialog.getByLabel("Email address").fill(address);
      await dialog.getByRole("combobox", { name: "Role" }).click();
      await owner.getByRole("option", { name: role, exact: true }).click();
      await dialog.getByLabel("Gridora").check();
      await dialog.getByRole("button", { name: "Send invite" }).click();
      await expect(owner.getByText(`Invite sent to ${address}.`, { exact: true })).toBeVisible();
      await expect(dialog).toBeHidden();
    }
    await screenIsClean(owner);
  });

  const writer = await fresh(browser, baseURL, owner);
  people.push(writer.context);
  const social = await fresh(browser, baseURL, owner);
  people.push(social.context);
  await acceptInvite(writer.context, writer.page, WRITER);
  await acceptInvite(social.context, social.page, SOCIAL);

  let postId = "";
  await test.step("the Writer writes a post and sends it for review", async () => {
    const w = writer.page;
    await w.goto("/posts");
    await w.getByRole("button", { name: "Write a post" }).first().click();
    await w.waitForURL(/\/posts\/[0-9a-f-]{36}/);
    await w.locator("#post-title").fill("Story stock sync");
    postId = new URL(w.url()).pathname.split("/").pop()!;
    await openSnippet(w);
    await w.locator("#post-slug").fill("story-stock-sync");
    await w.locator("#post-description").fill("How stock levels stay in step across shops.");
    await markdownMode(w);
    await w.locator("#post-body:visible").fill("Stock changes in one shop reach the others within minutes.");
    await expect(w.locator('[data-testid="problems-none"]:visible')).toBeVisible();
    await screenIsClean(w);
    await w.getByRole("button", { name: "Send for review" }).click();
    await expect(w.locator('[data-testid="review-result"]')).toContainText("Sent for review");
    // The Writer is done. Closing this browser context frees memory for the pages that follow (the compose page
    // with every network and a video is the heaviest one, and the Docker VM has 4 GB).
    await writer.context.close();
  });

  await test.step("the Owner approves the post and schedules it; the worker makes it visible", async () => {
    await owner.goto(`/posts/${postId}`);
    await expect(owner.locator('[data-testid="review"]:visible')).toContainText(
      "This post is waiting for review.",
    );
    await owner.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(owner.locator('[data-testid="review-result"]')).toBeVisible();
    // The page schedules the post it shows, so it has to show the approved one first.
    await expect(owner.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    const visibility = owner.locator('[data-testid="visibility"]:visible');
    await visibility.locator("#schedule-at").fill(localIn(30));
    await visibility.getByRole("button", { name: "Schedule", exact: true }).click();
    await expect(owner.locator('[data-testid="visibility-result"]')).toContainText("Scheduled for");
    expect((await mockControl(MOCK!).githubFiles()).files[BLOG_PATH]).toContain("draft: true");
    await screenIsClean(owner);
    // Time passes: the chosen moment is now in the past, so the worker's next sweep publishes the post.
    await withDb(
      (sql) => sql`update posts set scheduled_at = now() - interval '1 minute' where id = ${postId}`,
    );
  });

  await test.step("the Owner adds a video to the library", async () => {
    await owner.goto("/files");
    await owner.getByRole("button", { name: "Upload files" }).click();
    await owner
      .locator("#upload-files")
      .setInputFiles({ name: "launch.mp4", mimeType: "video/mp4", buffer: tinyMp4({ seconds: 3 }) });
    // Every app shares the file, so a member who works on Gridora only sees it too.
    await expect(owner.getByText("File added", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  });

  await test.step("the Social manager connects every offered network", async () => {
    const s = social.page;
    const have = async () =>
      (await withDb((sql) => sql`select distinct network from social_accounts`)).map((r) => r.network);
    for (const network of NETWORKS) {
      // One Meta sign-in offers the Facebook Page and its Instagram account together.
      if ((await have()).includes(network.toLowerCase())) continue;
      await s.goto("/accounts");
      await s.getByRole("button", { name: `Connect ${network}`, exact: true }).click();
      const dialog = s.getByRole("dialog");
      await dialog.getByRole("button", { name: `Continue to ${network}` }).click();
      await s.waitForURL(/\/accounts\?pending=/);
      const panel = s.getByTestId("pending-panel");
      // Gridora is the member's only app, so every account posts for it.
      for (const card of await panel.getByRole("checkbox", { name: /^Connect / }).all()) await card.check();
      await expect(panel.getByText("Posts for Gridora").first()).toBeVisible();
      await panel.getByRole("button", { name: /^Connect \d accounts?$/ }).click();
      await expect(s.getByTestId("pending-panel")).toHaveCount(0);
    }
    expect((await have()).sort()).toEqual(NETWORKS.map((n) => n.toLowerCase()).sort());
    for (const status of await s.getByTestId("account-status").all())
      await expect(status).toHaveText("Connected");
    await screenIsClean(s);
  });

  await test.step("the Social manager schedules one post with the video to every connected network", async () => {
    const s = social.page;
    // The Owner's page is not needed until Home is checked; an empty page releases its memory for this heavy one.
    await owner.goto("about:blank");
    await s.goto("/compose");
    await s.waitForLoadState("networkidle");
    const accounts = s.locator("fieldset").first();
    for (const box of await accounts.getByRole("checkbox").all()) await box.check();
    await s.getByLabel("Post text").fill("Stock sync is live in Gridora.");
    const mediaBox = s.getByRole("group", { name: "Pictures and video" });
    await mediaBox.getByRole("button", { name: "From Files" }).click();
    await s.getByRole("dialog").getByRole("checkbox", { name: "launch.mp4" }).check();
    await s.getByRole("button", { name: "Use 1 file" }).click();
    await expect(mediaBox.getByRole("button", { name: /^Video launch\.mp4, 1 of 1/ })).toBeVisible();
    await openTab(s, "Previews");
    const title = s.getByLabel(/YouTube title/i);
    if (await title.count()) await title.fill("Stock sync is live");
    await chooseTime(s, localIn(60));
    await screenIsClean(s);
    await s.getByRole("button", { name: "Schedule post" }).click();
    await s.waitForURL(/queued=schedule/);
    // Every account the Social manager connected gets a delivery. LinkedIn offers a profile and a company page, so
    // five networks make six accounts.
    const [{ n: accountCount }] = (await withDb(
      (sql) => sql`select count(*)::int as n from social_accounts`,
    )) as [{ n: number }];
    expect(accountCount).toBeGreaterThanOrEqual(NETWORKS.length);
    expect((await withDb((sql) => sql`select count(*)::int as n from social_deliveries`))[0]!.n).toBe(
      accountCount,
    );
    await withDb(async (sql) => {
      await sql`update social_posts set scheduled_at = now() - interval '1 minute'`;
      await sql`update social_deliveries set next_attempt_at = now() - interval '1 minute'`;
    });
  });

  await test.step("the worker publishes the blog post and every network delivery", async () => {
    await expect
      .poll(
        async () => (await withDb((sql) => sql`select status from posts where id = ${postId}`))[0]?.status,
        {
          timeout: 150_000,
          intervals: [2000],
        },
      )
      .toBe("visible");
    expect((await mockControl(MOCK!).githubFiles()).files[BLOG_PATH]).toContain("draft: false");
    await expect
      .poll(
        async () =>
          (
            await withDb(
              (sql) => sql`select count(*)::int as n from social_deliveries where status = 'published'`,
            )
          )[0]?.n,
        { timeout: 150_000, intervals: [2000] },
      )
      .toBe(await accountTotal());
    const posted = await mockControl(MOCK!).posted({});
    expect(posted.length).toBeGreaterThanOrEqual(NETWORKS.length);
  });

  await test.step("Home shows the results", async () => {
    await owner.goto("/?days=30");
    await expect(owner.locator("h1:visible")).toHaveText("Home");
    await expect(owner.getByTestId("tile-value").nth(1)).toHaveText(String(await accountTotal()));
    // The chart's table lists every network that published (readings such as likes arrive later, from the metrics job).
    await owner
      .getByRole("region", { name: "Posts by channel", exact: true })
      .getByRole("button", { name: "Show as table" })
      .click();
    const table = owner.getByRole("table", { name: /Posts by channel/ });
    for (const network of NETWORKS)
      await expect(table.getByRole("cell", { name: network, exact: true })).toBeVisible();
    await screenIsClean(owner);
  });

  for (const c of people) await c.close();
});
