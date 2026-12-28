import { expect, test, type Page } from "@playwright/test";
import { seriousViolations } from "./axe";
import { withDb } from "./db";

/** A post shown to somebody without an account: the link, the page, the answer and its end. */
async function clean() {
  await withDb(async (sql) => {
    await sql`delete from social_posts`;
    await sql`delete from social_account_apps`;
    await sql`delete from social_accounts where external_id like 'e2e-%'`;
    await sql`delete from media where file_name = 'client-page.png'`;
    await sql`delete from notifications where kind like 'social.client%'`;
    await sql`delete from rate_limit_counters where bucket like 'shared-%'`;
  });
}

let postId = "";
test.beforeEach(async () => {
  await clean();
  await withDb(async (sql) => {
    const accounts = await sql`
      insert into social_accounts (network, target_kind, external_id, name, handle, status)
      values ('x', 'profile', 'e2e-x', 'Gridora on X', '@gridora_e2e', 'connected'),
             ('linkedin', 'company_page', 'e2e-li', 'Gridora on LinkedIn', null, 'connected')
      returning id, network`;
    const [post] = await sql`
      insert into social_posts (main_text, status, author_name, author_id, scheduled_at, variants)
      values ('We open a second shop in May.', 'waiting_approval', 'Owner', (select id from members order by created_at limit 1),
              '2099-01-12T13:00:00Z', ${sql.json({ x: { text: "Second shop, in May.", thread: ["Directions follow."] } })})
      returning id`;
    postId = post!.id as string;
    for (const a of accounts)
      await sql`insert into social_deliveries (social_post_id, account_id) values (${postId}, ${a.id})`;
  });
});
test.afterAll(clean);

async function makeLink(page: Page): Promise<string> {
  await page.goto("/queue");
  await page.getByTestId("waiting-item").getByRole("button", { name: "Show to a client" }).click();
  const dialog = page.getByRole("dialog", { name: "Show this post to a client" });
  expect(await seriousViolations(page)).toEqual([]);
  await dialog.getByRole("radio", { name: "7 days" }).check();
  await dialog.getByRole("button", { name: "Make the link" }).click();
  const field = dialog.getByLabel("Link for the client");
  await expect(field).toHaveValue(/\/show\/[A-Za-z0-9_-]{43}$/);
  return new URL(await field.inputValue()).pathname;
}

test("a client sees the previews and answers, the approver reads it, and the link can be ended", async ({
  page,
  browser,
  baseURL,
}) => {
  const path = await makeLink(page);
  const context = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    viewport: page.viewportSize(),
  });
  const client = await context.newPage();
  const answer = await client.goto(path);
  expect(answer!.headers()).toMatchObject({
    "x-robots-tag": "noindex, nofollow",
    "referrer-policy": "no-referrer",
  });
  expect(answer!.headers()["cache-control"]).toContain("no-store");
  await expect(client.getByRole("heading", { level: 1 })).toHaveText("Does this post look good?");
  await expect(client.getByText("Planned for Monday 12 January 2099, 14:00 (Europe/Berlin).")).toBeVisible();
  await expect(client.getByTestId("show-linkedin")).toContainText("We open a second shop in May.");
  await expect(client.getByTestId("show-x")).toContainText("Second shop, in May.");
  await expect(client.getByTestId("show-x")).toContainText("Directions follow.");
  // Nothing else of the Studio is on the page.
  await expect(client.getByRole("navigation")).toHaveCount(0);
  await expect(client.getByRole("link")).toHaveCount(0);
  for (const theme of ["light", "dark"]) {
    await client.evaluate((name) => (document.documentElement.dataset.theme = name), theme);
    expect(await seriousViolations(client)).toEqual([]);
    expect(await client.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await client.screenshot({ path: test.info().outputPath(`client-${theme}.png`), fullPage: true });
  }

  // An incomplete answer says what is missing, at the field.
  await client.getByRole("button", { name: "Send answer" }).click();
  await expect(client.getByText("Choose one of the two answers.")).toBeVisible();
  await expect(client.getByRole("radio", { name: "Looks good" })).toBeFocused();
  await client.getByRole("radio", { name: "I would like a change" }).check();
  await client.getByLabel("What should change?").fill("Please name the street.");
  await client.getByLabel("Your name").fill("Client Example");
  await client.getByRole("button", { name: "Send answer" }).click();
  await expect(client.getByText("Thank you. The team has your request.")).toBeVisible();

  // The approver reads it beside the buttons, and the post still waits.
  await page.goto("/queue");
  const waiting = page.getByTestId("waiting-item");
  await expect(waiting).toContainText("Client Example asks for a change");
  await expect(waiting).toContainText("Please name the street.");
  await waiting.screenshot({ path: test.info().outputPath("waiting.png") });
  expect(await seriousViolations(page)).toEqual([]);
  const rows = await withDb((sql) => sql`select status from social_posts`);
  expect(rows).toEqual([{ status: "waiting_approval" }]);
  expect(
    await withDb((sql) => sql`select kind, link from notifications where kind like 'social.client%'`),
  ).toEqual([{ kind: "social.client_change", link: `/compose?post=${postId}` }]);

  // A changed post says that the answer is about an earlier version.
  await withDb((sql) => sql`update social_posts set main_text = 'We open in Hill Street in May.'`);
  await page.goto(`/compose?post=${postId}`);
  await expect(page.getByTestId("client-answers")).toContainText("About an earlier version of the post");

  // Ended, the address says the same as one that never was.
  await page.getByRole("button", { name: "Show to a client" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "End it now" }).click();
  await expect(page.getByText("The page is closed. Its link does not work any more.")).toBeVisible();
  for (const address of [path, `/show/${"a".repeat(43)}`]) {
    await client.goto(address);
    await expect(client.locator("h1")).toHaveText("This page does not work any more");
  }
  expect(await seriousViolations(client)).toEqual([]);
  const late = await context.request.post(`${path}/answer`, {
    data: { name: "Client", good: true },
    headers: { origin: new URL(client.url()).origin },
  });
  expect(late.status()).toBe(404);
  await context.close();
});
