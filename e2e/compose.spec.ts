import { expect, test, type Page } from "@playwright/test";
import { mockControl } from "../tools/mock-servers/src/client";
import { add, chooseNow, chooseTime, openTab, openWhen, press, saved } from "./composer";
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

/** Opens the composer and waits until the page has finished loading, so typing is never lost to a late render. */
async function open(page: Page, path = "/compose") {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

const pick = (page: Page, name: string) => page.getByRole("checkbox", { name: new RegExp(name) }).check();

const stored = () => withDb((sql) => sql`select main_text, status from social_posts`);
const noSideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("313 characters on X: what is too long is marked, sending is held back, one press fits it", async ({
  page,
}) => {
  await open(page);
  await expect(page.locator("h1")).toHaveText("Compose");
  await pick(page, "Gridora on X");
  await pick(page, "Gridora on LinkedIn");
  const text = `${"The shop is open every day of the week. ".repeat(7)}See you there soon.`;
  await page.getByLabel("Post text").fill(text);
  await expect(page.getByText("Underlined: too long for X.")).toBeVisible();
  await press(page, "Schedule post");
  await expect(page.getByTestId("composer-notice")).toHaveText("Not sent. One thing has to fit first.");
  // The press leads to the place where it is put right, also from the other tab of a phone.
  const cut = page.getByTestId("preview-x").getByRole("button", { name: "Cut to the last full sentence" });
  await expect(cut).toBeFocused();
  await expect(page.getByTestId("counter-x")).toContainText("299 / 280");
  await expect(page.getByTestId("over-x").locator("mark")).toHaveText(text.slice(280));
  await expect(page.getByTestId("needs-x")).toContainText("X allows 280 characters. This is 299.");
  await cut.click();
  await expect(page.getByTestId("counter-x")).toContainText("279 / 280");
  await expect(page.getByTestId("needs-x")).toHaveCount(0);
  await expect(page.getByLabel("LinkedIn version")).toHaveValue(text);
  await page.getByRole("button", { name: "Undo" }).last().click();
  await expect(page.getByTestId("counter-x")).toContainText("299 / 280");
  // It is a draft all the while, and nothing was sent.
  await saved(page);
  expect((await stored()).map((p) => p.status)).toEqual(["draft"]);
});

test("without an account the reason stands once, beside the choice, and leaves with it", async ({ page }) => {
  await open(page);
  const missing = page.getByText("Choose at least one account to post to.");
  await expect(missing).toHaveCount(0);
  await page.getByLabel("Post text").fill("New opening hours");
  await press(page, "Schedule post");
  await expect(page.getByRole("group", { name: "Post to" }).getByRole("alert")).toHaveText(
    "Choose at least one account to post to.",
  );
  await expect(missing).toHaveCount(1);
  await expect(missing).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("group", { name: "Post to" }).getByRole("checkbox").first()).toBeFocused();
  await pick(page, "Gridora on X");
  await expect(missing).toHaveCount(0);

  // A link that is none is said at its field, and sending leads there.
  await add(page, "Link", "not a link");
  await expect(page.getByRole("button", { name: "1 to fix", exact: true })).toBeVisible();
  await openTab(page, "Previews");
  await press(page, "Schedule post");
  const link = page.getByRole("textbox", { name: "Link", exact: true });
  await expect(link).toBeFocused();
  await expect(link).toHaveAttribute("aria-invalid", "true");
  await link.fill("https://example.com/hours");
  await expect(page.getByRole("button", { name: "1 to fix", exact: true })).toHaveCount(0);
  await saved(page);
  expect((await stored()).map((p) => p.status)).toEqual(["draft"]);
});

test("a draft that is gone says so and leads to the list of social posts", async ({ page }) => {
  await page.goto("/compose?post=00000000-0000-4000-8000-000000000000");
  await expect(page.locator("h1:visible")).toHaveText("Draft not found");
  await page.locator("main").getByRole("link", { name: "Go to Social posts" }).click();
  await expect(page.locator("h1:visible")).toHaveText("Social posts");
});

test("a link counts 23 on X, and what is typed in the X preview changes only X", async ({ page }) => {
  await open(page);
  await pick(page, "Gridora on X");
  await pick(page, "Gridora on LinkedIn");
  await page.getByLabel("Post text").fill("a".repeat(250));
  await add(page, "Link", `https://example.com/${"p".repeat(40)}`);
  await openTab(page, "Previews");
  await expect(page.getByTestId("counter-x")).toContainText("274 / 280");
  await page.getByLabel("X version").fill("c".repeat(100));
  await expect(page.getByTestId("counter-x")).toContainText("124 / 280");
  await expect(page.getByTestId("counter-linkedin")).toContainText("/ 3,000");
  await expect(page.getByLabel("LinkedIn version")).toHaveValue("a".repeat(250));
  await expect(page.getByTestId("preview-x")).toContainText("Only X gets this text.");
  await openTab(page, "Write");
  await expect(page.getByLabel("Post text")).toHaveValue("a".repeat(250));
  await openTab(page, "Previews");
  await press(page, "Use the shared text");
  await expect(page.getByLabel("X version")).toHaveValue("a".repeat(250));
});

test("Instagram without a picture says so, and can be left out of the post", async ({ page }) => {
  await open(page);
  await pick(page, "Gridora on Instagram");
  await pick(page, "Gridora on LinkedIn");
  await page.getByLabel("Post text").fill("A caption");
  await openTab(page, "Previews");
  await expect(page.getByTestId("needs-instagram")).toContainText("Instagram needs an image or video");
  await press(page, "Do not post to Instagram");
  await expect(page.getByTestId("preview-instagram")).toHaveCount(0);
  await expect(page.getByTestId("preview-linkedin")).toBeVisible();
});

test("a draft saves itself, and reopening it restores the accounts and text", async ({ page }) => {
  await open(page);
  await pick(page, "Gridora on X");
  await page.getByLabel("Post text").fill("Draft that is kept");
  await saved(page);
  await expect(page).toHaveURL(/\/compose\?post=/);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.getByLabel("Post text")).toHaveValue("Draft that is kept");
  await expect(page.getByRole("checkbox", { name: /Gridora on X/ })).toBeChecked();
  // Leaving in the middle of a word keeps the word: the request goes out with the page.
  await page.getByLabel("Post text").fill("Draft that is kept too");
  await page.goto("/queue");
  await expect.poll(async () => (await stored())[0]?.main_text).toBe("Draft that is kept too");
});

test("two windows with one draft: nothing is overwritten, and a person chooses", async ({
  page,
  context,
}) => {
  await open(page);
  await page.getByLabel("Post text").fill("Written first");
  await saved(page);
  const other = await context.newPage();
  await open(other, page.url());
  await other.getByLabel("Post text").fill("Written in the other window");
  await saved(other);
  await page.getByLabel("Post text").fill("Written here meanwhile");
  const choice = page.getByTestId("save-choice");
  await expect(choice).toContainText("This draft was changed in another window");
  expect((await stored())[0]!.main_text).toBe("Written in the other window");
  expect(await seriousViolations(page)).toEqual([]);
  await choice.getByRole("button", { name: "Keep this version" }).click();
  await saved(page);
  expect((await stored()).map((p) => p.main_text)).toEqual(["Written here meanwhile"]);
  await other.close();
});

test("a post is scheduled at the next free posting time, at a chosen one, or sent now", async ({ page }) => {
  await withDb((sql) => sql`delete from settings where key = 'schedule.default_slots'`);
  await open(page);
  await pick(page, "Gridora on LinkedIn");
  await page.getByLabel("Post text").fill("New opening hours");
  await expect(page.getByTestId("when")).toHaveText(/\d\d:\d\d$/);
  const dialog = await openWhen(page);
  await dialog.getByRole("radio", { name: /^Pick a time/ }).check();
  await dialog.getByRole("button", { name: "Later week" }).click();
  await expect(dialog.getByTestId("week").getByRole("button").first()).toBeEnabled();
  for (const theme of THEMES) {
    await page.evaluate((name) => (document.documentElement.dataset.theme = name), theme);
    expect(await seriousViolations(page)).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`when-${theme}.png`) });
  }
  const slot = dialog.getByTestId("week").getByRole("button").first();
  await slot.click();
  await expect(slot).toHaveAttribute("aria-pressed", "true");
  const at = await dialog.getByLabel(/^Send at/).inputValue();
  await dialog.getByRole("button", { name: "Done" }).click();
  await press(page, "Schedule post");
  await page.waitForURL(/queued=schedule/);
  const [row] = await withDb(
    (sql) =>
      sql`select status, to_char(scheduled_at at time zone 'Europe/Berlin', 'YYYY-MM-DD"T"HH24:MI') as at from social_posts`,
  );
  expect(row).toEqual({ status: "queued", at });

  await open(page);
  await pick(page, "Gridora on LinkedIn");
  await page.getByLabel("Post text").fill("Sent at once");
  await chooseNow(page);
  await press(page, "Publish now");
  await page.waitForURL(/queued=now/);
  await expect(page.getByTestId("delivery-linkedin")).toBeVisible();
});

test("a long text becomes a thread on X alone", async ({ page }) => {
  await open(page);
  await pick(page, "Gridora on X");
  await pick(page, "Gridora on LinkedIn");
  const text = "We open a second shop in May. It has more room for the workshop. ".repeat(9).trim();
  await page.getByLabel("Post text").fill(text);
  await openTab(page, "Previews");
  const x = page.getByTestId("preview-x");
  await x.getByRole("button", { name: "Make a thread" }).click();
  await expect(page.getByTestId("needs-x")).toHaveCount(0);
  await expect(page.getByLabel("X thread, part 2")).not.toHaveValue("");
  await expect(page.getByLabel("LinkedIn version")).toHaveValue(text);
  await expect(page.getByTestId("preview-linkedin").getByRole("button", { name: /thread/ })).toHaveCount(0);
  expect(await seriousViolations(page)).toEqual([]);
  await saved(page);
  const [row] = await withDb((sql) => sql`select variants from social_posts`);
  const own = (row!.variants as { x: { text: string; thread: string[] } }).x;
  expect([own.text, ...own.thread].join(" ")).toBe(text);
});

test("a copy of a post opens as a new draft, from Compose and from the list", async ({ page }) => {
  await open(page);
  await pick(page, "Gridora on LinkedIn");
  await page.getByLabel("Post text").fill("Again next year");
  await saved(page);
  const first = page.url();
  await page.getByRole("button", { name: "More for this post" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await page.waitForURL((url) => url.href !== first && /post=/.test(url.search));
  await page.waitForLoadState("networkidle");
  await expect(page.getByLabel("Post text")).toHaveValue("Again next year");
  await expect(page.getByRole("checkbox", { name: /Gridora on LinkedIn/ })).toBeChecked();
  await page.goto("/social-posts");
  await page
    .getByTestId("social-row")
    .first()
    .getByRole("button", { name: /^Actions for/ })
    .click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await page.waitForURL(/\/compose\?post=/);
  expect((await stored()).map((p) => p.main_text)).toEqual(Array(3).fill("Again next year"));
});

test("states, accessibility and no sideways scroll in both themes", async ({ page }) => {
  for (const theme of THEMES) {
    await openInTheme(page, "/compose", theme);
    await page.waitForLoadState("networkidle");
    await press(page, "Schedule post");
    await expect(page.getByText("Choose at least one account to post to.")).toHaveCount(1);
    expect(await seriousViolations(page)).toEqual([]);
    await pick(page, "Gridora on X");
    await pick(page, "Gridora on Instagram");
    await pick(page, "Gridora on LinkedIn");
    await page
      .getByLabel("Post text")
      .fill("We open a second shop in May. It has more room for the workshop. ".repeat(5).trim());
    await add(page, "Link", "https://example.com/second-shop");
    await add(page, "First comment", "Directions are on our site.");
    await page.getByRole("toolbar", { name: "Writing tools" }).getByRole("button", { name: "Emoji" }).click();
    await page.screenshot({ path: test.info().outputPath(`write-${theme}.png`), fullPage: true });
    expect(await seriousViolations(page)).toEqual([]);
    expect(await noSideways(page)).toBe(true);
    await openTab(page, "Previews");
    await expect(page.getByTestId("needs-x")).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(`previews-${theme}.png`), fullPage: true });
    expect(await seriousViolations(page)).toEqual([]);
    expect(await noSideways(page)).toBe(true);
  }
});

test("with no account connected the page says so and what to do", async ({ page }) => {
  await withDb(async (sql) => {
    await sql`delete from social_account_apps`;
    await sql`delete from social_accounts where external_id like 'e2e-%'`;
  });
  await open(page);
  await expect(page.getByRole("heading", { name: "No account to post to yet" })).toBeVisible();
  // Sending leads to the same explanation, and does not ask for a choice that is not there.
  await page.getByLabel("Post text").fill("New opening hours");
  await press(page, "Schedule post");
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
  await openTab(page, "Previews");
  await expect(page.getByLabel("X version")).toHaveValue("New opening hours");
  await withDb((sql) => sql`delete from social_accounts`);
});

test.describe("a member in Dhaka", () => {
  test.use({ timezoneId: "Asia/Dhaka" });

  test("reads their own time below the send time, and the post keeps the workspace's", async ({ page }) => {
    await open(page);
    const dialog = await openWhen(page);
    await dialog.getByRole("radio", { name: /^Pick a time/ }).check();
    const at = dialog.getByLabel("Send at (Europe/Berlin)");
    await at.fill("2099-01-12T14:00");
    await expect(page.getByText("That is 19:00 where you are (Asia/Dhaka).")).toBeVisible();
    await expect(at).toHaveAccessibleDescription(/That is 19:00/);
    await at.fill("2099-01-12T22:00");
    await expect(page.getByText(/^That is 03:00 on Tuesday 13 January/)).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await dialog.getByRole("button", { name: "Done" }).click();
    await pick(page, "Gridora on LinkedIn");
    await page.getByLabel("Post text").fill("New opening hours");
    await chooseTime(page, "2099-01-12T22:00");
    await press(page, "Schedule post");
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
  await openTab(page, "Previews");
  await expect(page.getByLabel("LinkedIn version")).toHaveValue("Read this guide\nSecond line");
});

test("the writing tools work in the text the cursor was in, and the previews stand beside it on a wide screen", async ({
  page,
}) => {
  await open(page);
  await pick(page, "Gridora on LinkedIn");
  const box = page.getByLabel("Post text");
  await box.fill("Count\nLabel");
  await box.press("ControlOrMeta+a");
  const tools = page.getByRole("toolbar", { name: "Writing tools" });
  await tools.getByRole("button", { name: "Bulleted list" }).click();
  // Networks show plain text, so the list is made of characters every network keeps.
  await expect(box).toHaveValue(/^(\S) Count\n\1 Label$/);
  await tools.getByRole("button", { name: "Undo" }).click();
  await expect(box).toHaveValue("Count\nLabel");
  if ((page.viewportSize()?.width ?? 0) < 1000) return;
  const preview = page.getByLabel("LinkedIn version");
  await preview.focus();
  await preview.press("ControlOrMeta+a");
  await tools.getByRole("button", { name: "Numbered list" }).click();
  await expect(preview).toHaveValue("1. Count\n2. Label");
  await expect(box).toHaveValue("Count\nLabel");
  const text = (await box.boundingBox())!;
  expect((await preview.boundingBox())!.x).toBeGreaterThan(text.x + text.width);
});

test("pictures are uploaded, dropped and chosen, described, put in order and left out on one network", async ({
  page,
}) => {
  const names = ["shelf.png", "counter.png", "door.png"];
  const forget = () => withDb((sql) => sql`delete from media where file_name in ${sql(names)}`);
  await forget();
  try {
    await open(page);
    await pick(page, "Gridora on X");
    await pick(page, "Gridora on Instagram");
    const box = page.getByRole("group", { name: "Pictures and video" });
    const files = box.getByRole("listitem").filter({ has: page.locator("[data-file]") });
    const order = () =>
      box
        .locator("[data-file]")
        .evaluateAll((all) => all.map((button) => button.getAttribute("aria-label")!.split(",")[0]));
    const picture = await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } });
    await page
      .getByTestId("compose-upload")
      .setInputFiles(names.slice(0, 2).map((name) => ({ name, mimeType: "image/png", buffer: picture })));
    await expect(files).toHaveCount(2);

    // Dropped on the page, a picture is uploaded like any other.
    const drop = await page.evaluateHandle(
      ([data, name]) => {
        const bytes = Uint8Array.from(atob(data!), (c) => c.charCodeAt(0));
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], name!, { type: "image/png" }));
        return transfer;
      },
      [picture.toString("base64"), names[2]!],
    );
    await page.getByLabel("Post text").dispatchEvent("drop", { dataTransfer: drop });
    await expect(files).toHaveCount(3);
    await page.getByLabel("Post text").fill("New shelf");

    // The description belongs to the file; the order to the post.
    await expect(box).toContainText("3 pictures have no description");
    await box.getByRole("button", { name: /^door\.png, 3 of 3/ }).click();
    const details = page.getByRole("dialog");
    await details.getByLabel("Description for people who cannot see it").fill("The green door of the shop");
    await details.getByRole("button", { name: "Move earlier" }).click();
    await details.getByRole("button", { name: "Move earlier" }).click();
    for (const theme of THEMES) {
      await page.evaluate((name) => (document.documentElement.dataset.theme = name), theme);
      expect(await seriousViolations(page)).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`picture-${theme}.png`) });
    }
    await details.getByRole("button", { name: "Done" }).click();
    await expect(details).toHaveCount(0);
    await expect(box).toContainText("2 pictures have no description");
    expect(await order()).toEqual(["door.png", "shelf.png", "counter.png"]);
    await expect
      .poll(() => withDb((sql) => sql`select description from media where file_name = 'door.png'`))
      .toEqual([{ description: "The green door of the shop" }]);

    // Removed with a way back.
    await box.getByRole("button", { name: "Remove shelf.png" }).click();
    await expect(files).toHaveCount(2);
    await page.getByRole("button", { name: "Undo" }).last().click();
    await expect(files).toHaveCount(3);

    // From the library: what is unchecked leaves, what is checked joins.
    await box.getByRole("button", { name: "Add more pictures or video" }).click();
    const dialog = page.getByRole("dialog", { name: "Choose pictures or video" });
    await dialog.getByRole("checkbox", { name: "counter.png" }).uncheck();
    await dialog.getByRole("button", { name: "Use 2 files" }).click();
    await expect(files).toHaveCount(2);
    await saved(page);

    for (const theme of THEMES) {
      await openInTheme(page, page.url(), theme);
      await expect(files).toHaveCount(2);
      expect(await order()).toEqual(["door.png", "shelf.png"]);
      expect(await seriousViolations(page)).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`files-${theme}.png`), fullPage: true });
      await openTab(page, "Previews");
      await expect(page.getByTestId("preview-x").getByRole("img")).toHaveCount(2);
      await expect(
        page.getByTestId("preview-instagram").getByRole("img", { name: "The green door of the shop" }),
      ).toBeVisible();
      await page.screenshot({ path: test.info().outputPath(`files-previews-${theme}.png`), fullPage: true });
      expect(await seriousViolations(page)).toEqual([]);
      expect(await noSideways(page)).toBe(true);
    }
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
  await add(page, "First comment", "The full list is on our site.");
  await expect(page.getByTestId("comment-left-out")).toContainText("Not added on Instagram");
  await openTab(page, "Previews");
  await expect(page.getByTestId("preview-comment-x")).toContainText("The full list is on our site.");
  expect(await noSideways(page)).toBe(true);
  expect(await seriousViolations(page)).toEqual([]);
  await saved(page);
  await page.reload();
  await expect(page.getByRole("textbox", { name: "First comment", exact: true })).toHaveValue(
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
