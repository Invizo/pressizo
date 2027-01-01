import { expect, test, type Page } from "@playwright/test";
import { mockControl } from "../tools/mock-servers/src/client";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { siteHost } from "../packages/core/src/site/profile";
import { REGISTRY_SITE } from "../packages/core/src/testing/site";
import { withDb } from "./db";
import { approveMockInstallation } from "./github";
import { OWNER, readMail, resetSignInLimits, signInThroughUi, clearMail } from "./signin-helpers";

// Needs a web app wired to the mock GitHub and that mock's control address.
const MOCK = process.env.E2E_GITHUB_MOCK_URL;
test.skip(!MOCK, "set E2E_GITHUB_MOCK_URL to the mock servers the web app talks to");

const WRITER = "review-writer@example.com";
let postId = "";
let insertedConnection = false;

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from notifications where member_id in (select id from members where email = ${WRITER})`;
    await sql`delete from posts where app_slug = 'reviewapp'`;
    await sql`delete from members where email = ${WRITER}`;
    await sql`delete from apps where slug = 'reviewapp'`;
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
    await sql`insert into apps (slug, name, blog_enabled) values ('reviewapp', 'Review App', true)`;
    const [role] = await sql`select id from roles where built_in_key = 'writer'`;
    const [member] = await sql`insert into members (email, name, role_id, app_scope)
      values (${WRITER}, 'Wren Writer', ${role!.id}, ${["reviewapp"]}) returning id`;
    const [row] =
      await sql`insert into posts (app_slug, slug, title, description, date, body, status, author_id, author_name)
      values ('reviewapp', 'sync-stock', 'Sync stock', 'How stock stays in step.', '2027-01-05', 'Step one.', 'hidden', ${member!.id}, 'Wren Writer')
      returning id`;
    postId = row!.id as string;
  });
});
test.afterAll(clean);

test("a Writer sends a post for review and the Editor sends it back with a note, by email and in the Studio", async ({
  page,
  browser,
  baseURL,
}) => {
  await resetSignInLimits();
  const writerContext = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const writer = await writerContext.newPage();
  await clearMail(WRITER);
  await signInThroughUi(writer, WRITER);

  // The Writer sends the post for review: it is committed as a hidden draft first.
  await writer.goto(`/posts/${postId}`);
  await expect(writer.locator('[data-testid="problems-none"]:visible')).toBeVisible();
  await expect(writer.getByRole("button", { name: "Send for review" })).toBeEnabled();
  await writer.getByRole("button", { name: "Send for review" }).click();
  await expect(writer.locator('[data-testid="review-result"]')).toContainText("Sent for review");
  await expect(writer.locator("body")).toContainText("This post is waiting for review.");
  const files = (await mockControl(MOCK!).githubFiles()).files;
  expect(files["src/content/blog/reviewapp/sync-stock.md"]).toContain("draft: true");
  const [inReview] = await withDb((sql) => sql`select status from posts where id = ${postId}`);
  expect(inReview!.status).toBe("in_review");

  // The reviewer (the Owner, signed in by the setup project) finds it waiting and sends it back with a note.
  await page.goto(`/posts/${postId}`);
  await expect(page.locator('[data-testid="review"]:visible')).toContainText(
    "This post is waiting for review.",
  );
  const sendBack = page.getByRole("button", { name: "Send back with a note" });
  await expect(sendBack).toBeDisabled();
  await page.locator("#review-note:visible").fill("Add a screenshot of step 2");
  await sendBack.click();
  await expect(page.locator('[data-testid="review-result"]')).toContainText("Sent back.");

  // Back to hidden, with the note kept.
  const [row] = await withDb((sql) => sql`select status, review_note from posts where id = ${postId}`);
  expect(row).toMatchObject({ status: "hidden", review_note: "Add a screenshot of step 2" });

  // The author is emailed: Mailpit holds the message with the note and a link to the post.
  const mail = await readMail(WRITER, "Your blog post needs changes");
  expect(mail).toContain("Add a screenshot of step 2");
  expect(mail).toContain(`/posts/${postId}`);

  // The author sees the note in the editor and a notice in the Studio.
  await writer.goto(`/posts/${postId}`);
  await expect(writer.locator('[data-testid="review-note"]:visible')).toContainText(
    "Add a screenshot of step 2",
  );
  await expect(writer.locator('[data-testid="notices-unread"]')).toHaveText(/1/);
  await writer.getByTestId("notices-button").click();
  await expect(writer.getByRole("dialog")).toContainText(
    'sent "Sync stock" back: Add a screenshot of step 2',
  );
  await writer.getByRole("button", { name: "Mark all as read" }).click();
  await expect(writer.locator('[data-testid="notices-unread"]')).toHaveCount(0);
  await writerContext.close();
});

test("a post in review is locked for the Writer until they take it back, and an older page of the reviewer cannot publish it", async ({
  page,
  browser,
  baseURL,
}, info) => {
  await withDb((sql) => sql`update posts set status = 'in_review' where id = ${postId}`);
  await resetSignInLimits();
  const writerContext = await browser.newContext({
    baseURL,
    viewport: page.viewportSize(),
    storageState: { cookies: [], origins: [] },
  });
  const writer = await writerContext.newPage();
  await signInThroughUi(writer, WRITER);
  await writer.goto(`/posts/${postId}`);
  const review = writer.locator('[data-testid="review"]:visible');
  await expect(review).toContainText("The text is locked until then.");
  await expect(writer.locator("#post-title:visible")).toHaveAttribute("readonly", "");
  await expect(writer.getByRole("button", { name: "Save to GitHub" })).toHaveCount(0);
  await info.attach("locked", {
    body: await writer.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  // The reviewer has the post open, and may still correct it.
  await page.goto(`/posts/${postId}`);
  await expect(page.locator("#post-title:visible")).not.toHaveAttribute("readonly", "");
  await expect(page.getByRole("button", { name: "Take back to edit" })).toHaveCount(0);

  await review.getByRole("button", { name: "Take back to edit" }).click();
  await expect(writer.getByRole("button", { name: "Send for review" })).toBeVisible();
  const title = writer.locator("#post-title:visible");
  await expect(title).not.toHaveAttribute("readonly", "");
  await title.fill("Sync stock, second thoughts");
  await expect
    .poll(async () => (await withDb((sql) => sql`select draft_fields from posts where id = ${postId}`))[0])
    .toMatchObject({ draft_fields: { title: "Sync stock, second thoughts" } });

  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.locator('[data-testid="visibility-result"]')).toContainText("Reload the page");
  const [row] = await withDb((sql) => sql`select status from posts where id = ${postId}`);
  expect(row!.status).toBe("hidden");
  await writerContext.close();
});

test("an open page announces a post that waits for approval, and the author hears when it is published", async ({
  page,
  browser,
  baseURL,
}, info) => {
  await withDb(
    (sql) => sql`delete from notifications where member_id = (select id from members where email = ${OWNER})`,
  );
  await resetSignInLimits();
  const writerContext = await browser.newContext({
    baseURL,
    viewport: page.viewportSize(),
    storageState: { cookies: [], origins: [] },
  });
  const writer = await writerContext.newPage();
  await signInThroughUi(writer, WRITER);
  const toast = (on: Page) => on.getByRole("region", { name: /^Notifications/ }).getByRole("listitem");

  // The reviewer has a page open and does nothing. The Writer sends the post.
  await clearMail(OWNER);
  await page.clock.install();
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("notices-unread")).toHaveCount(0);
  await writer.goto(`/posts/${postId}`);
  await writer.getByRole("button", { name: "Send for review" }).click();
  await expect(writer.locator('[data-testid="review-result"]')).toContainText(
    "told by email and in the Studio",
  );
  const mail = await readMail(OWNER, "is waiting for your review");
  expect(mail).toContain('Wren Writer sent the blog post "Sync stock" for Review App for review.');
  expect(mail).toContain(`/posts/${postId}`);
  await expect(toast(page)).toHaveCount(0);
  await page.clock.fastForward(30_000);
  await expect(toast(page)).toContainText('Wren Writer sent "Sync stock" for review.');
  await expect(page.getByTestId("notices-unread")).toHaveText(/1/);
  await page.screenshot({ path: info.outputPath("toast.png") });
  expect(await seriousViolations(page), "toast").toEqual([]);
  await toast(page).getByRole("button", { name: "Open" }).click();
  await expect(page).toHaveURL(new RegExp(`/posts/${postId}$`));
  await expect(page.getByTestId("notices-unread")).toHaveCount(0);

  // The Writer waits on another page. The reviewer publishes; the Writer hears it when they look at the tab again.
  await writer.goto("/posts");
  await writer.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.locator('[data-testid="visibility-result"]')).toContainText("Published");
  await writer.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(toast(writer)).toContainText(
    `published "Sync stock". It goes live on ${siteHost(REGISTRY_SITE)}`,
  );
  await writer.getByTestId("notices-button").click();
  const panel = writer.getByRole("dialog", { name: "Notifications" });
  await expect(panel).toContainText('published "Sync stock"');
  // The message may close meanwhile, which cancels its animation.
  await writer.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)));
  await writer.screenshot({ path: info.outputPath("panel.png") });
  await panel.getByRole("link", { name: "Open" }).click();
  await expect(writer).toHaveURL(new RegExp(`/posts/${postId}$`));
  await expect(writer.getByTestId("notices-unread")).toHaveCount(0);
  await writerContext.close();
});

test("the review panel passes axe in both themes", async ({ page }) => {
  await withDb((sql) => sql`update posts set status = 'in_review', review_note = null where id = ${postId}`);
  for (const theme of THEMES) {
    await openInTheme(page, `/posts/${postId}`, theme);
    await expect(page.locator('[data-testid="review"]:visible')).toBeVisible();
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    expect(await seriousViolations(page)).toEqual([]);
  }
});
