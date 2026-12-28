import { expect, test, type Page } from "@playwright/test";
import { mockControl } from "../tools/mock-servers/src/client";
import { withDb } from "./db";
import { THEMES, openInTheme, seriousViolations } from "./axe";

// Set by the test stack: the mock networks the web app talks to.
const MOCK = process.env.E2E_ACCOUNTS_MOCK_URL;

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
             ('instagram', 'instagram', 'e2e-ig', 'Gridora on Instagram', '@gridora_ig', 'connected'),
             ('linkedin', 'company_page', 'e2e-li', 'Gridora on LinkedIn', null, 'connected')
      returning id`;
    for (const r of rows)
      await sql`insert into social_account_apps (account_id, app_slug) values (${r.id}, 'e2e-gridora')`;
  });
});
test.afterAll(clean);

/** A button kept as aria-disabled stays focusable, so it is pressed with the keyboard (Playwright will not click it). */
async function press(page: Page, name: string) {
  const button = page.getByRole("button", { name });
  await button.focus();
  await page.keyboard.press("Enter");
}

/** Opens the composer and waits until the page has finished loading, so typing is never lost to a late render. */
async function open(page: Page, path = "/compose") {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

const pick = (page: Page, name: string) => page.getByRole("checkbox", { name: new RegExp(name) }).check();

test("313 characters on X: counter, highlighted overflow, and the message that blocks sending", async ({
  page,
}) => {
  await open(page);
  await expect(page.locator("h1")).toHaveText("Compose");
  await pick(page, "Gridora on X");
  await page.getByLabel("Post text").fill("a".repeat(313));
  await expect(page.getByTestId("counter-x")).toContainText("313 / 280");
  await expect(page.getByTestId("over-x").locator("mark")).toHaveText("a".repeat(33));
  await expect(page.getByTestId("needs-x")).toContainText("X allows 280 characters. This is 313.");
  await press(page, "Publish now");
  await expect(page.getByRole("alert").first()).toContainText("The problems are listed under each network");
  await expect(page.getByTestId("blocked-list")).toContainText("X allows 280 characters. This is 313.");
  // Nothing was saved or queued.
  expect(await withDb((sql) => sql`select count(*)::int as n from social_posts`)).toEqual([{ n: 0 }]);
});

test("without an account the reason stands once, beside the choice, and leaves with it", async ({ page }) => {
  await open(page);
  await expect(
    page.getByText("Write once, then check and adjust the text for each network.", { exact: true }),
  ).toBeVisible();
  const missing = page.getByText("Choose at least one account to post to.");
  await expect(missing).toHaveCount(0);
  await page.getByLabel("Post text").fill("New opening hours");
  // The link is wrong as well: that reason stays with the send buttons.
  await page.getByRole("textbox", { name: "Link" }).fill("not a link");
  await press(page, "Publish now");
  await expect(missing).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Post to" }).getByRole("alert")).toHaveText(
    "Choose at least one account to post to.",
  );
  const box = page.getByRole("checkbox", { name: /Gridora on X/ });
  await expect(page.getByRole("group", { name: "Post to" }).getByRole("checkbox").first()).toBeFocused();
  await expect(missing).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("blocked-list").getByRole("listitem")).toHaveCount(1);
  expect(await withDb((sql) => sql`select count(*)::int as n from social_posts`)).toEqual([{ n: 0 }]);

  await box.check();
  await expect(missing).toHaveCount(0);
  // With the link put right nothing is left to list.
  await page.getByRole("textbox", { name: "Link" }).fill("https://example.com/hours");
  await expect(page.getByTestId("blocked-list")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Publish now" })).toBeEnabled();
});

test("a draft that is gone says so and leads to the queue", async ({ page }) => {
  await page.goto("/compose?post=00000000-0000-4000-8000-000000000000");
  await expect(page.locator("h1:visible")).toHaveText("Draft not found");
  await page.locator("main").getByRole("link", { name: "Go to Queue" }).click();
  await expect(page.locator("h1:visible")).toHaveText("Queue");
});

test("a link counts 23 on X, and an X version overrides only X", async ({ page }) => {
  await open(page);
  await pick(page, "Gridora on X");
  await pick(page, "Gridora on LinkedIn");
  await page.getByLabel("Post text").fill("a".repeat(250));
  await page.getByRole("textbox", { name: "Link" }).fill(`https://example.com/${"p".repeat(40)}`);
  await expect(page.getByTestId("counter-x")).toContainText("274 / 280");
  await page.getByLabel("Post text").fill("b".repeat(600));
  await expect(page.getByTestId("counter-x")).toContainText("/ 280");
  await page.getByRole("checkbox", { name: "Write a different version for X" }).check();
  await page.getByLabel("X version").fill("c".repeat(100));
  await expect(page.getByTestId("counter-x")).toContainText("124 / 280");
  await expect(page.getByTestId("counter-linkedin")).toContainText("/ 3,000");
  await expect(page.getByTestId("preview-x")).toContainText("c".repeat(100));
  await expect(page.getByTestId("preview-linkedin")).toContainText("b".repeat(600));
});

test("Instagram without media is blocked with its own message", async ({ page }) => {
  await open(page);
  await pick(page, "Gridora on Instagram");
  await page.getByLabel("Post text").fill("A caption");
  await expect(page.getByTestId("needs-instagram")).toContainText("Instagram needs an image or video");
  await press(page, "Schedule post");
  await expect(page.getByRole("alert").first()).toBeVisible();
});

test("saving a draft keeps it, and reopening it restores the accounts and text", async ({ page }) => {
  await open(page);
  await pick(page, "Gridora on X");
  await page.getByLabel("Post text").fill("Draft that is kept");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved. It is not sent anywhere.", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/compose\?post=/);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.getByLabel("Post text")).toHaveValue("Draft that is kept");
  await expect(page.getByRole("checkbox", { name: /Gridora on X/ })).toBeChecked();
});

test("states, accessibility and no sideways scroll in both themes", async ({ page }) => {
  for (const theme of THEMES) {
    await openInTheme(page, "/compose", theme);
    await page.waitForLoadState("networkidle");
    await press(page, "Publish now");
    await expect(page.getByText("Choose at least one account to post to.")).toHaveCount(1);
    expect(await seriousViolations(page)).toEqual([]);
    await pick(page, "Gridora on X");
    await pick(page, "Gridora on Instagram");
    await page.getByLabel("Post text").fill("x".repeat(300));
    await expect(page.getByTestId("counter-x")).toContainText("300 / 280");
    expect(await seriousViolations(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test("with no account connected the page says so and what to do", async ({ page }) => {
  await withDb(async (sql) => {
    await sql`delete from social_account_apps`;
    await sql`delete from social_accounts where external_id like 'e2e-%'`;
  });
  await open(page);
  await expect(page.getByRole("heading", { name: "No account to post to yet" })).toBeVisible();
  await expect(page.getByText("Choose an account to see its limits and preview.").first()).toBeVisible();
  // Sending leads to the same explanation, and does not ask for a choice that is not there.
  await page.getByLabel("Post text").fill("New opening hours");
  await press(page, "Publish now");
  await expect(page.getByRole("group", { name: "Post to" })).toBeFocused();
  await expect(page.getByText("Choose at least one account to post to.")).toHaveCount(0);
  // An Owner connects one themselves: the page does not send them to somebody else.
  await expect(page.getByRole("link", { name: "Connect an account" })).toHaveAttribute("href", "/accounts");
  await expect(page.getByText(/someone who manages/i)).toHaveCount(0);
  for (const theme of THEMES) {
    await openInTheme(page, "/compose", theme);
    expect(await seriousViolations(page)).toEqual([]);
  }

  // Previewing the role Writer, they see what a Writer sees.
  await page.goto("/team/roles");
  const writer = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Writer" }) });
  await writer.getByRole("button", { name: "Preview as Writer" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  try {
    await open(page);
    await expect(page.getByRole("heading", { name: "No account to post to yet" })).toBeVisible();
    await expect(page.getByText(/^Someone who manages accounts can connect one/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Connect an account" })).toHaveCount(0);
  } finally {
    await page.getByRole("button", { name: "Exit preview" }).click();
    await expect(page.locator("[data-preview-banner]")).toHaveCount(0);
  }
});

test("a text written before the first account is connected is still there afterwards", async ({ page }) => {
  test.skip(!MOCK, "set E2E_ACCOUNTS_MOCK_URL to the mock servers the web app talks to");
  await mockControl(MOCK!).reset();
  await withDb(async (sql) => {
    await sql`delete from social_account_apps`;
    await sql`delete from social_accounts`;
  });
  await open(page);
  await page.getByLabel("Post text").fill("New opening hours");
  await page.getByRole("link", { name: "Connect an account" }).click();
  await page.waitForURL(/\/accounts$/);
  await page.getByRole("button", { name: "Connect X", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Continue to X" }).click();
  await page.waitForURL(/\/accounts\?pending=/);
  await page.getByRole("button", { name: "Connect 1 account" }).click();
  await expect(page.getByTestId("account-row")).toHaveCount(1);
  await page.getByRole("button", { name: / posts for .+\. Change$/ }).click();
  await page.getByRole("checkbox", { name: / on X posts for Gridora$/ }).check();
  await expect(page.getByText(/on X now posts for Gridora\.$/)).toBeVisible();
  await open(page);
  await expect(page.getByLabel("Post text")).toHaveValue("New opening hours");
  await page.getByRole("group", { name: "Post to" }).getByRole("checkbox").first().check();
  await expect(page.getByTestId("preview-x")).toContainText("New opening hours");
  await withDb((sql) => sql`delete from social_accounts`);
});

test.describe("a member in Dhaka", () => {
  test.use({ timezoneId: "Asia/Dhaka" });

  test("reads their own time below the send time, and the post keeps the workspace's", async ({ page }) => {
    await open(page);
    const at = page.getByLabel("Send at (Europe/Berlin)");
    await at.fill("2099-01-12T14:00");
    await expect(page.getByText("That is 19:00 where you are (Asia/Dhaka).")).toBeVisible();
    await expect(at).toHaveAccessibleDescription(/That is 19:00/);
    await at.fill("2099-01-12T22:00");
    await expect(page.getByText(/^That is 03:00 on Tuesday 13 January/)).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await pick(page, "Gridora on LinkedIn");
    await page.getByLabel("Post text").fill("New opening hours");
    await page.getByRole("button", { name: "Schedule post" }).click();
    await page.waitForURL(/queued=/);
    const rows = await withDb((sql) => sql`select scheduled_at from social_posts`);
    expect((rows[0]!.scheduled_at as Date).toISOString()).toBe("2099-01-12T21:00:00.000Z");
  });
});

test("partial failure: each account shows its own result and Retry sends only to the failed one", async ({
  page,
}) => {
  const postId = await withDb(async (sql) => {
    const [post] = await sql`
      insert into social_posts (main_text, status, author_name) values ('Release notes are up', 'partly_failed', 'Owner')
      returning id`;
    const accounts =
      await sql`select id, network from social_accounts where external_id in ('e2e-x', 'e2e-li')`;
    for (const a of accounts) {
      if (a.network === "linkedin")
        await sql`insert into social_deliveries (social_post_id, account_id, status, remote_id, remote_url, published_at)
                  values (${post!.id}, ${a.id}, 'published', 'urn:li:share:1', 'https://example.com/li/1', now())`;
      else
        await sql`insert into social_deliveries (social_post_id, account_id, status, attempts, error_kind, last_error)
                  values (${post!.id}, ${a.id}, 'failed', 1, 'permanent', 'X refused the post: duplicate content.')`;
    }
    return post!.id as string;
  });
  await open(page, `/compose?post=${postId}`);
  const li = page.getByTestId("delivery-linkedin");
  await expect(li).toContainText("Published");
  await expect(li.getByRole("link", { name: "Open on the network" })).toHaveAttribute(
    "href",
    "https://example.com/li/1",
  );
  const x = page.getByTestId("delivery-x");
  await expect(x).toContainText("Failed");
  await expect(x).toContainText("X refused the post: duplicate content.");
  await expect(li.getByRole("button")).toHaveCount(0);
  await x.getByRole("button", { name: "Retry Gridora on X" }).click();
  await expect(x).toContainText("Waiting to send");
  const rows = await withDb(
    (
      sql,
    ) => sql`select a.network, d.status from social_deliveries d join social_accounts a on a.id = d.account_id
                 where d.social_post_id = ${postId} order by a.network`,
  );
  expect(rows.map((r) => `${r.network}:${r.status}`).sort()).toEqual(["linkedin:published", "x:pending"]);
});

test("bold, linked text pasted into the composer keeps only its text, and the preview shows it as posted", async ({
  page,
}) => {
  await open(page);
  await pick(page, "Gridora on LinkedIn");
  const box = page.getByLabel("Post text");
  await box.focus();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/html", '<p>Read <b>this</b> <a href="https://example.com">guide</a></p>');
    data.setData("text/plain", "Read this guide\r\nSecond\u00a0line");
    document.activeElement!.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(box).toHaveValue("Read this guide\nSecond line");
  await expect(page.getByTestId("preview-linkedin")).toContainText("Read this guide");
  await expect(page.getByTestId("preview-linkedin")).toContainText("Second line");
  await expect(page.getByTestId("preview-linkedin").locator("a, b, strong")).toHaveCount(0);
});

test("the text box has formatting buttons, and the settings sit beside it on a wide screen", async ({
  page,
}) => {
  await open(page);
  await pick(page, "Gridora on LinkedIn");
  const box = page.getByLabel("Post text");
  await box.fill("Count\nLabel");
  await box.press("ControlOrMeta+a");
  await page
    .getByRole("toolbar", { name: "Writing tools" })
    .first()
    .getByRole("button", { name: "Bulleted list" })
    .click();
  // Networks show plain text, so the list is made of characters every network keeps.
  await expect(box).toHaveValue(/^(\S) Count\n\1 Label$/);

  const text = (await box.boundingBox())!;
  const settings = (await page.getByRole("complementary", { name: "Post settings" }).boundingBox())!;
  if ((page.viewportSize()?.width ?? 0) > 760) expect(settings.x).toBeGreaterThan(text.x + text.width);
  else expect(settings.y).toBeGreaterThan(text.y + text.height);
});

test("only the chosen files show, picked from the library in a dialog", async ({ page }) => {
  const names = ["shelf.png", "counter.png"];
  const forget = () => withDb((sql) => sql`delete from media where file_name in ${sql(names)}`);
  await forget();
  try {
    await open(page);
    const box = page.getByRole("group", { name: "Pictures and video" });
    const dialog = page.getByRole("dialog", { name: "Choose pictures or video" });
    await expect(box.getByText("Nothing chosen yet.")).toBeVisible();
    await expect(box.locator("img")).toHaveCount(0);

    // Files added here join the library and the choice.
    await box.getByRole("button", { name: "Add pictures or video" }).click();
    const picture = await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } });
    await page
      .getByTestId("compose-upload")
      .setInputFiles(names.map((name) => ({ name, mimeType: "image/png", buffer: picture })));
    await expect(dialog.getByRole("button", { name: "Use 2 files" })).toBeEnabled();
    await dialog.getByRole("checkbox", { name: "shelf.png" }).uncheck();
    await dialog.getByRole("button", { name: "Use 1 file" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(box.getByRole("listitem")).toHaveText(["counter.png"]);

    // Cancel changes nothing; the order is the one they were chosen in.
    const change = box.getByRole("button", { name: "Change the choice" });
    await change.click();
    await dialog.getByRole("checkbox", { name: "shelf.png" }).check();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(box.getByRole("listitem")).toHaveText(["counter.png"]);
    await expect(change).toBeFocused();
    await change.click();
    await expect(dialog.getByRole("checkbox", { name: "shelf.png" })).not.toBeChecked();
    await dialog.getByRole("checkbox", { name: "shelf.png" }).check();
    await dialog.getByRole("button", { name: "Use 2 files" }).click();
    await expect(box.getByRole("listitem")).toHaveText(names.toReversed());

    await page.getByLabel("Post text").fill("New shelf");
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(/post=/);
    for (const theme of THEMES) {
      await openInTheme(page, page.url(), theme);
      await expect(box.getByRole("listitem")).toHaveText(names.toReversed());
      await box.scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath(`chosen-${theme}.png`) });
      expect(await seriousViolations(page)).toEqual([]);
      await change.click();
      await expect(dialog).toBeVisible();
      await page.screenshot({ path: test.info().outputPath(`library-${theme}.png`) });
      expect(await seriousViolations(page)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.keyboard.press("Escape");
    }

    await box.getByRole("button", { name: "Remove counter.png" }).click();
    await expect(box.getByRole("listitem")).toHaveText(["shelf.png"]);
    await expect(change).toBeFocused();
  } finally {
    await withDb((sql) => sql`delete from social_posts`);
    await forget();
  }
});

test("a first comment is kept with the draft and shown under the networks that get it", async ({ page }) => {
  await open(page);
  await pick(page, "Gridora on X");
  await pick(page, "Gridora on Instagram");
  await page.getByLabel("Post text").fill("New opening hours");
  await page.getByLabel("First comment", { exact: true }).fill("The full list is on our site.");
  await expect(page.getByTestId("preview-comment-x")).toContainText("The full list is on our site.");
  await expect(page.getByTestId("comment-left-out")).toContainText("Not added on Instagram");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await seriousViolations(page)).toEqual([]);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "First comment" })).toHaveValue(
    "The full list is on our site.",
  );
});

test("a failed first comment is tried again alone, and a short link leads on and counts the click", async ({
  page,
  browser,
}) => {
  const postId = await withDb(async (sql) => {
    const [post] = await sql`
      insert into social_posts (main_text, status, author_name, first_comment, short_links)
      values ('Release notes are up', 'published', 'Owner', 'Read them here', true) returning id`;
    const [x] = await sql`select id from social_accounts where external_id = 'e2e-x'`;
    const [d] = await sql`
      insert into social_deliveries (social_post_id, account_id, status, remote_id, published_at, comment_status, comment_error)
      values (${post!.id}, ${x!.id}, 'published', '1', now(), 'failed', 'X refused the comment.') returning id`;
    await sql`delete from short_links where code = 'e2eCode'`;
    await sql`insert into short_links (code, target, delivery_id) values ('e2eCode', 'https://example.com/notes', ${d!.id})`;
    return post!.id as string;
  });
  const reader = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const answer = await reader.request.get("/l/e2eCode", {
    maxRedirects: 0,
    headers: { "user-agent": "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15" },
  });
  expect(answer.status()).toBe(302);
  expect(answer.headers().location).toBe("https://example.com/notes");
  await reader.close();

  await open(page, `/compose?post=${postId}`);
  const x = page.getByTestId("delivery-x");
  await expect(x).toContainText("1 click on the short links");
  await expect(x).toContainText("First comment not added: X refused the comment.");
  expect(await seriousViolations(page)).toEqual([]);
  await x.getByRole("button", { name: "Try the comment again on Gridora on X" }).click();
  await expect(x).toContainText("First comment: waiting to be added");
  const rows = await withDb((sql) => sql`select status, comment_status from social_deliveries`);
  expect(rows).toEqual([expect.objectContaining({ status: "published", comment_status: "waiting" })]);
});
