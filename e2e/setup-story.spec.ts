import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mockControl } from "../tools/mock-servers/src/client";
import { seriousViolations } from "./axe";
import { settleCredentialCache, withDb } from "./db";
import { returnedApproved } from "./github";
import { markdownMode } from "./post-body";
import { clearMail, readCode, readMail } from "./signin-helpers";

// Task 7.1: the story of the self-service setup, run in the four story projects (1280 and 390 px, light and dark).
// An Owner starts with a Studio that has no GitHub App and no X client values: the pages create the App, install it,
// set X up and connect it. A role is made on the Roles page and a person is invited with it; that person writes a post
// in the visual editor and uses AI writing help. Everything outside is a mock. Runs against the setup-stack web app
// (compose.test.yaml `web-setup`, E2E_SETUP_BASE_URL) and its own mock server (E2E_SETUP_MOCK_URL).
const MOCK = process.env.E2E_SETUP_MOCK_URL;
const SETUP_URL = process.env.E2E_SETUP_BASE_URL;
test.skip(!MOCK || !SETUP_URL, "needs E2E_SETUP_BASE_URL and E2E_SETUP_MOCK_URL (the setup stack)");
test.use({ baseURL: SETUP_URL, actionTimeout: 20_000 });

const PERSON = "story-author@example.com";
const ROLE = "Story author";
const AI_MOCK = process.env.E2E_AI_MOCK_URL;

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from ai_keys`;
    await sql`delete from ai_connections`;
    await sql`delete from social_deliveries`;
    await sql`delete from social_posts`;
    await sql`delete from social_account_apps`;
    await sql`delete from pending_connections`;
    await sql`delete from oauth_states`;
    await sql`delete from social_accounts`;
    await sql`delete from post_revisions`;
    await sql`delete from posts`;
    await sql`delete from repo_connection`;
    await sql`delete from github_installations`;
    await sql`delete from apps`;
    await sql`delete from connection_credentials where "group" in ('github_app', 'x')`;
    await sql`delete from settings where key = 'posts.storage'`;
    await sql`delete from notifications where member_id in (select id from members where email = ${PERSON})`;
    await sql`delete from sessions where member_id in (select id from members where email = ${PERSON})`;
    await sql`delete from verifications where split_part(identifier, '-otp-', 2) = ${PERSON}`;
    await sql`delete from sign_in_attempts where email = ${PERSON}`;
    await sql`delete from invites where email = ${PERSON}`;
    await sql`delete from members where email = ${PERSON}`;
    await sql`delete from roles where name = ${ROLE}`;
  });
}

test.beforeEach(async () => {
  await mockControl(MOCK!).reset();
  await fetch(`${AI_MOCK}/control/reset`, { method: "POST" });
  await clean();
  await settleCredentialCache();
});
test.afterAll(clean);

async function screenIsClean(page: Page) {
  await expect(page).toHaveTitle(/.+/);
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)));
  expect(await seriousViolations(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test("an Owner sets the Studio up from its pages, makes a role, and the invited person writes with AI help", async ({
  page: owner,
  browser,
}) => {
  test.setTimeout(300_000);

  await test.step("the Owner connects with GitHub, chooses the account there and connects the repository", async () => {
    await owner.goto("/integrations");
    await owner.getByRole("radio", { name: /^GitHub/ }).check();
    await owner.getByRole("button", { name: "Continue with GitHub" }).click();
    await owner.getByRole("button", { name: "Connect with GitHub" }).click();
    await owner.getByRole("button", { name: /^An organization/ }).click();
    await screenIsClean(owner);
    await owner.getByLabel("Organization name").fill("example-org");
    await owner.getByRole("button", { name: "Continue to GitHub" }).click();
    await returnedApproved(owner);
    await screenIsClean(owner);
    await owner.getByRole("button", { name: "Connect this repository" }).click();
    await expect(owner.getByTestId("github-status")).toHaveText("Connected");
    const row = owner.getByTestId("app-list").getByRole("listitem").filter({ hasText: "Gridora" });
    await row.getByLabel("Blog").check();
    await expect(owner.getByText("Blog is on for Gridora.", { exact: true })).toBeVisible();
    await row.getByLabel("Social").check();
    await expect(owner.getByText("Social is on for Gridora.", { exact: true })).toBeVisible();
  });

  await test.step("the Owner sets X up in the page and connects it", async () => {
    await owner.goto("/accounts");
    const card = owner.getByTestId("network-x");
    await expect(card.getByText("Set up needed")).toBeVisible();
    await card.getByRole("button", { name: "Set up X" }).click();
    const dialog = owner.getByRole("dialog");
    await dialog.getByRole("button", { name: "Paste the two values" }).click();
    await dialog.getByLabel("Client ID").fill("story-x-client");
    await dialog.getByLabel("Client secret").fill("story-x-secret-value");
    await dialog.getByRole("button", { name: "Save setup" }).click();
    await expect(dialog).toHaveCount(0);
    await card.getByRole("button", { name: "Connect X" }).click();
    await owner.getByRole("dialog").getByRole("button", { name: "Continue to X" }).click();
    await owner.waitForURL(/\/accounts\?pending=/);
    const panel = owner.getByTestId("pending-panel");
    await panel.getByRole("checkbox", { name: /posts for Gridora$/ }).check();
    await panel.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(owner.getByTestId("account-status")).toHaveText("Connected");
    await screenIsClean(owner);
  });

  await test.step("the Owner makes a role, cannot give it Set up connections, and invites a person with it", async () => {
    await owner.goto("/team/roles");
    await owner.getByRole("button", { name: "New role" }).click();
    const dialog = owner.getByRole("dialog");
    await dialog.getByLabel("Role name").fill(ROLE);
    await dialog.getByLabel(/View posts and files/).check();
    await dialog.getByLabel(/Write and save hidden posts/).check();
    await dialog.getByLabel(/Use AI writing help/).check();
    await expect(dialog.getByLabel(/Set up connections/)).toBeDisabled();
    await dialog.getByRole("button", { name: "Create role" }).click();
    await expect(owner.getByText(`${ROLE} created.`, { exact: true })).toBeVisible();

    await owner.goto("/team");
    await clearMail(PERSON);
    await owner.getByRole("button", { name: "Invite someone" }).click();
    const invite = owner.getByRole("dialog");
    await invite.getByLabel("Email address").fill(PERSON);
    await invite.getByRole("combobox", { name: "Role" }).click();
    await owner.getByRole("option", { name: ROLE, exact: true }).click();
    await invite.getByLabel("Gridora").check();
    await invite.getByRole("button", { name: "Send invite" }).click();
    await expect(owner.getByText(`Invite sent to ${PERSON}.`, { exact: true })).toBeVisible();
  });

  const { colorScheme, hasTouch } = test.info().project.use;
  const person: BrowserContext = await browser.newContext({
    baseURL: SETUP_URL,
    storageState: { cookies: [], origins: [] },
    viewport: owner.viewportSize() ?? { width: 1280, height: 800 },
    colorScheme: colorScheme ?? "light",
    hasTouch: hasTouch ?? false,
  });
  const p = await person.newPage();
  try {
    await test.step("the person accepts the invite", async () => {
      const mail = await readMail(PERSON, "invited");
      const link = mail.match(/https?:\/\/\S+\/invite\/[A-Za-z0-9_-]+/)![0];
      await p.goto(new URL(link).pathname);
      await p.getByRole("button", { name: "Email me a code" }).click();
      await p.getByLabel("6-digit code").fill(await readCode(PERSON));
      await p.getByRole("button", { name: "Join the team" }).click();
      await p.waitForURL((url) => url.pathname === "/");
    });

    await test.step("the person connects their own key and writes in the visual editor with AI help", async () => {
      await p.goto("/settings");
      await p.waitForLoadState("networkidle");
      await p.getByLabel("Provider", { exact: true }).selectOption("openai");
      await p.getByLabel("OpenAI API key").fill("sk-mock-story");
      await p.getByRole("button", { name: "Check and connect key" }).click();
      await expect(p.locator("#ai").getByText("Connected", { exact: true })).toBeVisible();

      await p.goto("/posts");
      await p.getByRole("button", { name: "Write a post" }).first().click();
      await p.waitForURL(/\/posts\/[0-9a-f-]{36}/);
      await p.locator("#post-title").fill("Story visual post");
      await expect(p.locator('[data-testid="body-editor"]')).toHaveAttribute("data-mode", "visual");
      const body = p.getByRole("textbox", { name: "Post text" }).first();
      await body.click();
      await p.keyboard.type("Stock levels stay in step across shops.");
      await p.keyboard.press("End");
      await p.getByTestId("ai-body").getByRole("button", { name: "Rewrite" }).click();
      await p.getByRole("button", { name: "Choose a model" }).click();
      await p.getByRole("option", { name: "mock-model", exact: true }).click();
      await p.getByRole("button", { name: "Send", exact: true }).click();
      await p.getByRole("button", { name: "Replace the whole text" }).click();
      await expect(body).toContainText("Suggestion: Stock levels stay in step across shops.");
      await markdownMode(p);
      await expect(p.locator("#post-body:visible")).toHaveValue(/Suggestion: Stock levels/);
      await screenIsClean(p);
    });
  } finally {
    await person.close();
  }
});
