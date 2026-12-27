import { expect, test, type Page } from "@playwright/test";
import { mockControl } from "../tools/mock-servers/src/client";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";
import { approveMockInstallation } from "./github";

// Needs a web app wired to the mock GitHub. The scheduled test also
// needs the worker running against the same database and mock (scratchpad e2e-worker-up.sh locally).
const MOCK = process.env.E2E_GITHUB_MOCK_URL;
test.skip(!MOCK, "set E2E_GITHUB_MOCK_URL to the mock servers the web app talks to");

let postId = "";
let insertedConnection = false;
const PATH = "src/content/blog/visapp/sync-stock.md";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from posts where app_slug = 'visapp'`;
    await sql`delete from apps where slug = 'visapp'`;
    if (insertedConnection) {
      await sql`delete from repo_connection`;
      await sql`delete from github_installations`;
    }
  });
}

test.beforeEach(async () => {
  await mockControl(MOCK!).reset();
  await clean();
  await withDb(async (sql) => {
    const existing = await sql`select 1 from repo_connection`;
    if (existing.length === 0) {
      await sql`insert into repo_connection (id, installation_id, owner, repo, branch, status)
        values (1, '1001', 'example-org', 'example-store', 'main', 'connected')`;
      await approveMockInstallation(sql);
      insertedConnection = true;
    }
    await sql`insert into apps (slug, name, blog_enabled) values ('visapp', 'Visibility App', true)`;
    const [row] =
      await sql`insert into posts (app_slug, slug, title, description, date, body, status, author_name)
      values ('visapp', 'sync-stock', 'Sync stock', 'How stock stays in step.', '2027-01-05', 'Step one.', 'hidden', 'Ana')
      returning id`;
    postId = row!.id as string;
  });
});
test.afterAll(clean);

const files = async () => (await mockControl(MOCK!).githubFiles()).files;
const panel = (page: Page) => page.locator('[data-testid="visibility"]:visible');
const result = (page: Page) => page.locator('[data-testid="visibility-result"]');
const statusOf = async () =>
  (await withDb((sql) => sql`select status from posts where id = ${postId}`))[0]!.status;

/** A moment in the workspace zone as a datetime-local value, `minutes` from now. */
const localIn = (minutes: number) => {
  const d = new Date(Date.now() + minutes * 60_000);
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Berlin",
    dateStyle: "short",
    timeStyle: "short",
  }).format(d);
  return parts.replace(" ", "T");
};

test("Publish commits draft: false and says it goes live after the next site deploy; Switch to draft reverses it", async ({
  page,
}) => {
  await page.goto(`/posts/${postId}`);
  await expect(panel(page)).toContainText("Draft.");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(result(page)).toContainText("after the next site deploy");
  expect((await files())[PATH]).toContain("draft: false");
  expect(await statusOf()).toBe("visible");
  await expect(panel(page)).toContainText("Published.");

  await page.getByRole("button", { name: "Switch to draft" }).click();
  await expect(result(page)).toContainText("Switched to draft.");
  expect((await files())[PATH]).toContain("draft: true");
  expect(await statusOf()).toBe("hidden");
});

test("scheduling states the time in the workspace time zone and can be cancelled; a past time is refused", async ({
  page,
}) => {
  await page.goto(`/posts/${postId}`);
  // The Schedule form is a client component: fill and press it only once the page has hydrated.
  await page.waitForLoadState("networkidle");
  await page.locator("#schedule-at").fill(localIn(-60));
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(result(page)).toContainText("has already passed in Europe/Berlin");
  expect(await statusOf()).toBe("hidden");

  await page.locator("#schedule-at").fill("2099-12-21T09:00");
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(result(page)).toContainText("Scheduled for 21 Dec 2099, 09:00 (Europe/Berlin)");
  await expect(panel(page)).toContainText("Scheduled for 21 Dec 2099, 09:00 (Europe/Berlin).");
  expect(await statusOf()).toBe("scheduled");
  expect((await files())[PATH]).toContain("draft: true");

  await page.getByRole("button", { name: "Cancel schedule" }).click();
  await expect(panel(page)).toContainText("Draft.");
  expect(await statusOf()).toBe("hidden");
});

test("the worker publishes a scheduled post when its time comes", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-light", "waits for the worker's one minute sweep, run once");
  test.setTimeout(180_000);
  await page.goto(`/posts/${postId}`);
  await page.waitForLoadState("networkidle"); // Before that the form does not notice what is typed.
  await page.locator("#schedule-at").fill(localIn(30));
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(result(page)).toContainText("Scheduled for");
  expect(await statusOf()).toBe("scheduled");
  // Time passes: the chosen moment is now in the past, so the next sweep picks the post up.
  await withDb(
    (sql) => sql`update posts set scheduled_at = now() - interval '1 minute' where id = ${postId}`,
  );
  await expect.poll(statusOf, { timeout: 120_000, intervals: [2000] }).toBe("visible");
  expect((await files())[PATH]).toContain("draft: false");
  await page.reload();
  await expect(panel(page)).toContainText("Published.");
});

test("a failed publish shows Failed to publish with the reason, and Retry publishes it", async ({ page }) => {
  await withDb(
    (
      sql,
    ) => sql`update posts set status = 'failed', last_error = 'GitHub did not answer. Nothing was changed.',
      scheduled_at = null where id = ${postId}`,
  );
  await page.goto(`/posts/${postId}`);
  await expect(panel(page)).toContainText("Failed to publish");
  await expect(page.locator('[data-testid="visibility-reason"]:visible')).toContainText(
    "GitHub did not answer. Nothing was changed.",
  );
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(result(page)).toContainText("Published.");
  expect(await statusOf()).toBe("visible");
  expect((await files())[PATH]).toContain("draft: false");
});

test("the visibility panel passes axe in both themes, in each state", async ({ page }) => {
  for (const state of ["hidden", "failed", "visible"]) {
    await withDb(
      (sql) =>
        sql`update posts set status = ${state}, last_error = ${state === "failed" ? "GitHub did not answer." : null} where id = ${postId}`,
    );
    for (const theme of THEMES) {
      await openInTheme(page, `/posts/${postId}`, theme);
      await expect(panel(page)).toBeVisible();
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
      expect(await seriousViolations(page), `${state} ${theme}`).toEqual([]);
    }
  }
});
