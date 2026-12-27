import { expect, test, type Page } from "@playwright/test";
import { mockControl } from "../tools/mock-servers/src/client";
import { csrfTokensOf, withDb } from "./db";
import { connectAndApprove, findAccounts, setUpMockSite } from "./github";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { clearMail, OWNER } from "./signin-helpers";

// Needs a web app wired to a mock GitHub (GITHUB_API_URL and friends) and that mock's control address.
const MOCK = process.env.E2E_GITHUB_MOCK_URL;
const WEBHOOK_SECRET = process.env.E2E_GITHUB_WEBHOOK_SECRET ?? "e2e-only-webhook-secret";
const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";
test.skip(!MOCK, "set E2E_GITHUB_MOCK_URL to the mock servers the web app talks to");

const control = () => mockControl(MOCK!);

test.beforeEach(async ({ page, baseURL }) => {
  await control().reset();
  await withDb(async (sql) => {
    await sql`delete from post_revisions`;
    await sql`delete from posts`;
    await sql`delete from repo_connection`;
    await sql`delete from github_installations`;
    await sql`delete from apps`;
    await sql`delete from settings where key like 'github.%'`;
  });
  // Tests must never reach GitHub itself: any browser request to github.com fails the test.
  page.on("request", (r) => {
    const host = new URL(r.url()).hostname;
    if (host === "github.com" || host.endsWith(".github.com") || host.endsWith("githubusercontent.com"))
      throw new Error(`Test request reached ${host}`);
  });
  void baseURL;
});

// Leave the database as other specs expect it: no connection, no apps (the shell spec checks "no apps yet").
test.afterAll(async () => {
  await withDb(async (sql) => {
    await sql`delete from post_revisions`;
    await sql`delete from posts`;
    await sql`delete from repo_connection`;
    await sql`delete from github_installations`;
    await sql`delete from apps`;
    await sql`delete from settings where key like 'github.%'`;
  });
});

async function connect(page: Page) {
  await page.goto("/integrations");
  await connectAndApprove(page);
  await page.getByRole("button", { name: "Connect this repository" }).click();
  await expect(page.getByTestId("github-status")).toHaveText("Connected");
}

test("before connecting: says nothing is connected and offers the install, in both themes", async ({
  page,
}) => {
  for (const theme of THEMES) {
    await openInTheme(page, "/integrations", theme);
    await expect(page.locator("h1")).toHaveText("Integrations");
    await expect(page.getByRole("heading", { name: "No repository is connected" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Nothing here yet" })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("connect: install, choose repository and branch, see status and the site's apps switched off", async ({
  page,
}) => {
  await connect(page);
  await expect(page.locator("dd", { hasText: "example-org/example-store" })).toBeVisible();
  await expect(page.getByText("Last successful check")).toBeVisible();
  await expect(page.getByText("Not checked yet")).toHaveCount(0);
  const list = page.getByTestId("app-list").getByRole("listitem");
  await expect(list).toHaveCount(4);
  await expect(list.first()).toContainText("FraudGuard");
  const switches = page.getByTestId("app-list").getByRole("switch");
  await expect(switches).toHaveCount(8);
  for (const box of await switches.all()) await expect(box).not.toBeChecked();
  for (const theme of THEMES) {
    await openInTheme(page, "/integrations", theme);
    expect(await seriousViolations(page)).toEqual([]);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("per-app switches persist and can be turned off again", async ({ page }) => {
  await connect(page);
  const blog = page.getByLabel("Blog", { exact: true }).nth(1);
  const row = page.getByTestId("app-list").getByRole("listitem").filter({ hasText: "Gridora" });
  await row.getByLabel("Blog").check();
  await expect(page.getByText("Blog is on for Gridora.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(row.getByLabel("Blog")).toBeChecked();
  await expect(row.getByLabel("Social")).not.toBeChecked();
  await row.getByLabel("Blog").uncheck();
  await expect(page.getByText("Blog is off for Gridora.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(row.getByLabel("Blog")).not.toBeChecked();
  void blog;
});

test("refresh lists a new app switched off; an unreadable registry keeps the list and shows the error", async ({
  page,
}) => {
  await connect(page);
  const registry = (await control().githubFiles()).files["src/apps/registry.ts"]!;
  const withNew = registry
    .replace(
      "import { config as invizoai }",
      'import { config as brandnew } from "./brandnew/config";\nimport { config as invizoai }',
    )
    .replace("invizoai].map", "invizoai, brandnew].map");
  await control().githubPush({
    files: {
      "src/apps/registry.ts": withNew,
      "src/apps/brandnew/config.ts":
        'export const config = {\n  slug: "brandnew",\n  name: "Brand New",\n};\n',
      "src/content/blog/brandnew/.gitkeep": "",
    },
  });
  await page.getByRole("button", { name: "Refresh apps and posts" }).click();
  const added = page.getByTestId("app-list").getByRole("listitem").filter({ hasText: "Brand New" });
  await expect(added).toBeVisible();
  await expect(added.getByLabel("Blog")).not.toBeChecked();
  await expect(added.getByLabel("Social")).not.toBeChecked();

  await control().githubPush({
    files: { "src/apps/registry.ts": "export const appConfigs = load().map(v);\n" },
  });
  await page.getByRole("button", { name: "Refresh apps and posts" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "app list could not be read" })).toBeVisible();
  await expect(page.getByTestId("app-list").getByRole("listitem")).toHaveCount(5);
});

test("a post written directly in the repository is imported on refresh", async ({ page }) => {
  await connect(page);
  await control().githubPush({
    files: {
      "src/content/blog/gridora/from-pages-cms.md":
        "---\ntitle: From Pages CMS\ndescription: Written on GitHub.\ndate: 2026-11-12\ndraft: true\n---\n\nBody.\n",
      "src/content/blog/gridora/broken.md": "no frontmatter\n",
    },
  });
  await page.getByRole("button", { name: "Refresh apps and posts" }).click();
  await expect(page.getByRole("heading", { name: "Files that could not be imported" })).toBeVisible();
  await expect(page.getByText("src/content/blog/gridora/broken.md")).toBeVisible();
  const rows = await withDb((sql) => sql`select title, status, date::text as date from posts`);
  expect(rows).toEqual([{ title: "From Pages CMS", status: "hidden", date: "2026-11-12" }]);
});

test("App uninstalled on GitHub: shows Disconnected, drops the way to save and emails the Owner", async ({
  page,
  baseURL,
}) => {
  await connect(page);
  await clearMail(OWNER);
  await control().githubUninstall(webhookTarget(baseURL));
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId("github-status")).toHaveText("Disconnected", { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await expect(page.getByText("Saving posts is turned off until an Owner connects again.")).toBeVisible();
  // The approval went with the installation: a new install starts from the beginning.
  await expect(page.getByTestId("github-accounts")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Connect with GitHub" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh apps and posts" })).toHaveCount(0);
  await expect(async () => {
    const found = (await (
      await fetch(
        `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${OWNER} subject:"disconnected"`)}`,
      )
    ).json()) as { messages?: unknown[] };
    expect(found.messages?.length).toBe(1);
  }).toPass({ timeout: 10_000 });
});

// The mock sends these requests itself, so it needs an address of the web app that it can reach (in Docker: http://web:3000).
const webhookTarget = (baseURL: string | undefined) => ({
  url: `${process.env.E2E_WEBHOOK_BASE_URL ?? baseURL}/api/github/webhook`,
  secret: WEBHOOK_SECRET,
});
/** GitHub's install page as Connect with GitHub opens it for this member, without opening it. */
async function toInstallPage(page: Page): Promise<URL> {
  const res = await page.request.get("/api/github/install", { maxRedirects: 0 });
  const installPage = new URL(res.headers()["location"]!);
  expect(installPage.pathname).toMatch(/\/apps\/[^/]+\/installations\/new$/);
  return installPage;
}
const picker = (page: Page) => page.getByRole("heading", { name: "Choose the repository and branch" });
const accountRow = (page: Page, login: string) =>
  page.getByTestId("github-accounts").getByRole("listitem").filter({ hasText: login });
const repositories = (page: Page) => page.getByTestId("repository-list").getByRole("option");
const repository = (page: Page, name: string) => repositories(page).filter({ hasText: name });
const search = (page: Page) => page.getByRole("combobox", { name: "Repository" });
const switcher = (page: Page, login: string) => page.getByRole("button", { name: `Account ${login}` });
async function switchTo(page: Page, from: string, to: string) {
  await switcher(page, from).click();
  await page.getByRole("menuitemradio", { name: to }).click();
  await expect(switcher(page, to)).toBeVisible();
}

test("Connect with GitHub opens GitHub's own page at once, and an Owner's choice there needs no approval here", async ({
  page,
}) => {
  await page.goto("/integrations");
  const visited: string[] = [];
  page.on("request", (r) => {
    if (r.isNavigationRequest()) visited.push(new URL(r.url()).pathname);
  });
  await page.getByRole("link", { name: "Connect with GitHub" }).click();
  await page.waitForURL(/\/integrations\?github=approved/);
  expect(visited[0]).toBe("/api/github/install");
  expect(visited[1]).toMatch(/\/apps\/[^/]+\/installations\/new$/);
  await expect(accountRow(page, "example-org")).toContainText("Approved");
  await expect(page.getByRole("button", { name: "Approve example-org" })).toHaveCount(0);
  const log = await withDb(
    (sql) =>
      sql`select actor_email from activity_log where action = 'github.installation_approved' order by id desc limit 1`,
  );
  expect(log[0]?.actor_email).toBe(OWNER);
  await expect(repository(page, "example-store")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByLabel("Branch")).toHaveValue("main");
});

test("an installation nobody approved: its account is shown, its repositories are not, and a direct request is refused", async ({
  page,
}) => {
  await findAccounts(page);
  await expect(page.getByRole("status").first()).toContainText("An Owner must approve an account below");
  const row = page.getByTestId("github-accounts").getByRole("listitem");
  await expect(row).toContainText("example-org");
  await expect(row).toContainText("Organization");
  await expect(row).toContainText("Waiting for approval");
  await expect(picker(page)).toHaveCount(0);
  await expect(page.getByText("example-org/example-store")).toHaveCount(0);
  for (const theme of THEMES) {
    await openInTheme(page, "/integrations", theme);
    expect(await seriousViolations(page)).toEqual([]);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // The Owner may have other sessions from other specs: only the token of this page's own session gets past the form check.
  const answers: string[] = [];
  for (const token of await csrfTokensOf(OWNER)) {
    const direct = await page.request.post("/api/github/connect", {
      data: { installationId: "1001", repository: "example-org/example-store", branch: "main" },
      headers: { "x-csrf-token": token, origin: new URL(page.url()).origin },
    });
    expect(direct.status()).toBe(403);
    answers.push(((await direct.json()) as { error: string }).error);
  }
  expect(answers).toContain("installation_not_approved");
  const branches = await page.request.get(
    "/api/github/branches?installation=1001&repository=example-org/example-store",
  );
  expect(branches.status()).toBe(403);
  const listed = await page.request.get("/api/github/repositories?installation=1001");
  expect(listed.status()).toBe(403);

  await page.getByRole("button", { name: "Decline example-org" }).click();
  await expect(page.getByTestId("github-accounts")).toHaveCount(0);
});

test("an installation number typed into the return address is refused when GitHub says it is someone else's", async ({
  page,
}) => {
  await control().githubInstallation({ id: 6666, login: "someone-else", userAccess: false });
  await findAccounts(page);
  const installPage = await toInstallPage(page);
  const state = installPage.searchParams.get("state")!;
  await page.goto(`/api/github/callback?installation_id=6666&setup_action=install&state=${state}`);
  await page.waitForURL(/\/integrations\?github=no_access/);
  await expect(page.getByRole("alert").first()).toContainText("has no access to that installation");
  await expect(page.getByText("someone-else")).toHaveCount(0);
  // Without a state only GitHub's return after a change of repositories is quiet, and it adds nothing either.
  await page.goto("/api/github/callback?installation_id=6666&setup_action=update");
  await page.waitForURL(/\/integrations$/);
  await expect(page.getByTestId("github-accounts").getByRole("listitem")).toHaveCount(1);
  await page.goto("/api/github/callback?installation_id=6666&setup_action=install");
  await page.waitForURL(/\/integrations\?github=state/);
});

test("two accounts: only an approved one is offered, and a personal account's repository can be connected", async ({
  page,
}) => {
  await control().githubInstallation({
    id: 2002,
    login: "example-user",
    type: "User",
    repositories: ["example-store", "notes"],
  });
  await findAccounts(page);
  // The Owner looked for them but chose neither, so both wait.
  await expect(accountRow(page, "example-org")).toContainText("Waiting for approval");
  await expect(accountRow(page, "example-user")).toContainText("Waiting for approval");
  await expect(accountRow(page, "example-user")).toContainText("Personal account");
  await page.getByRole("button", { name: "Approve example-org" }).click();
  await expect(picker(page)).toBeVisible();
  await switcher(page, "example-org").click();
  await expect(page.getByRole("menuitemradio")).toHaveText(["example-org"]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Approve example-user" }).click();
  await expect(accountRow(page, "example-user")).toContainText("Approved");
  await switchTo(page, "example-org", "example-user");
  await expect(repositories(page)).toHaveCount(2);
  const connectButton = page.getByRole("button", { name: "Connect this repository" });
  await expect(connectButton).toBeDisabled();
  await repository(page, "notes").click();
  await expect(page.getByTestId("chosen-repository")).toHaveText("example-user/notes");
  await expect(page.getByLabel("Branch")).toHaveValue("main");
  await expect(page.getByText("Reading the branches from GitHub")).toHaveCount(0);
  await expect(page.getByTestId("connection-map")).toContainText("example-user/notes, main");
  expect(await seriousViolations(page)).toEqual([]);
  await connectButton.click();
  await expect(page.getByTestId("github-status")).toHaveText("Connected");
  await expect(page.locator("dd", { hasText: "example-user/notes" })).toBeVisible();
  // The account in use cannot be removed; the other one can, after a question that Escape closes. Loaded afresh, so
  // that no message from the steps above is still going away while the key is pressed.
  await page.goto("/integrations");
  await expect(page.getByRole("button", { name: "Remove example-user" })).toHaveCount(0);
  const remove = page.getByRole("button", { name: "Remove example-org" });
  await remove.click();
  await expect(page.getByRole("dialog")).toContainText("Remove example-org from the Studio?");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(remove).toBeFocused();
  await remove.click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByTestId("github-accounts").getByRole("listitem")).toHaveCount(1);
});

const MANY = Array.from({ length: 130 }, (_, i) => `project-${String(i).padStart(3, "0")}`);

test("the picker: search in all repositories, switch the account, choose with the keyboard, in both themes", async ({
  page,
}) => {
  await control().githubInstallation({ id: 2002, login: "example-user", type: "User", repositories: MANY });
  await findAccounts(page);
  await page.getByRole("button", { name: "Approve example-org" }).click();
  await page.getByRole("button", { name: "Approve example-user" }).click();
  await expect(accountRow(page, "example-user")).toContainText("Approved");
  for (const theme of THEMES) {
    await openInTheme(page, "/integrations", theme);
    // With two accounts nothing is chosen for the person, also when one account has a single repository.
    await expect(repositories(page)).toHaveCount(1);
    await expect(repository(page, "example-store")).toHaveAttribute("aria-checked", "false");
    // Nor does the row look chosen while nobody is typing.
    await expect(repository(page, "example-store")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await search(page).fill("store");
    await switchTo(page, "example-org", "example-user");
    await expect(search(page)).toHaveValue("");
    await expect(repositories(page)).toHaveCount(100);
    // The last changed comes first, with what is known about it.
    await expect(repositories(page).first()).toContainText("project-129");
    await expect(repositories(page).first()).toContainText("Private");
    await expect(repositories(page).first()).toContainText(/Changed \d{1,2} Nov 2026/);
    await expect(page.getByText("The 100 last changed of 130 repositories.")).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // project-004 is not among the rows drawn. The search finds it.
    await search(page).fill("PROJECT-004");
    await expect(repositories(page)).toHaveCount(1);
    await search(page).fill("no-such-repository");
    await expect(repositories(page)).toHaveCount(0);
    await expect(
      page.getByText('No repository of example-user has "no-such-repository" in its name.'),
    ).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  }
  await search(page).fill("project-00");
  await expect(repositories(page)).toHaveCount(10);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(repository(page, "project-008")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("connection-map")).toContainText("example-user/project-008, main");
  // Tab goes on to the branch and the button; Enter there connects.
  await expect(page.getByText("Reading the branches from GitHub")).toHaveCount(0);
  await page.getByRole("button", { name: "Connect this repository" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("dd", { hasText: "example-user/project-008" })).toBeVisible();
});

test("Manage accounts: a repository added on GitHub is in the list on return", async ({ page }) => {
  await page.goto("/integrations");
  await connectAndApprove(page);
  await expect(repositories(page)).toHaveCount(1);
  // On GitHub's page the person gives the App one more repository of the same account.
  await control().githubInstallation({
    id: 1001,
    login: "example-org",
    repositories: ["example-store", "docs"],
  });
  await switcher(page, "example-org").click();
  await page.getByRole("menuitem", { name: "Manage accounts" }).click();
  await page.waitForURL(/\/integrations\?github=known/);
  await expect(repositories(page)).toHaveCount(2);
  await expect(repository(page, "docs")).toBeVisible();
  await expect(page.getByTestId("github-accounts").getByRole("listitem")).toHaveCount(1);
});

test("GitHub fails for one account: its name, the reason and a second try", async ({ page }) => {
  await page.goto("/integrations");
  await connectAndApprove(page);
  await control().fail({
    service: "github",
    status: 500,
    times: null,
    pathIncludes: "/installation/repositories",
  });
  await page.goto("/integrations");
  const alert = page
    .getByRole("alert")
    .filter({ hasText: "The repositories of example-org could not be read." });
  await expect(alert).toContainText("GitHub did not answer as expected.", { timeout: 20_000 });
  await control().clearFaults("github");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(repositories(page)).toHaveCount(1);
  await expect(alert).toHaveCount(0);
});

test("add another account: GitHub's page opens and the account chosen there comes back approved", async ({
  page,
}) => {
  await page.goto("/integrations");
  await connectAndApprove(page);
  await control().githubInstallation({ id: 2002, login: "example-user", type: "User" });
  await page.getByRole("link", { name: "Add another account or organization" }).click();
  await page.waitForURL(/\/integrations\?github=approved/);
  await expect(page.getByTestId("github-accounts").getByRole("listitem")).toHaveCount(2);
  await expect(accountRow(page, "example-user")).toContainText("Approved");
  // Nothing else has the App: the search says so and stays in the Studio.
  await page.getByRole("link", { name: "Find accounts that already have the App" }).click();
  await page.waitForURL(/\/integrations\?github=none/);
  await expect(page.getByRole("status").first()).toContainText("no other account that has the App");
});

test("suspended on GitHub: disconnected with that reason, and back by itself when unsuspended", async ({
  page,
  baseURL,
}) => {
  await connect(page);
  await control().githubSuspend(webhookTarget(baseURL));
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId("github-status")).toHaveText("Disconnected", { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await expect(page.getByRole("alert").first()).toContainText("the App is suspended for example-org");
  await expect(page.getByTestId("github-accounts").getByRole("listitem")).toContainText(
    "Suspended on GitHub",
  );
  await expect(picker(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByTestId("github-status")).toHaveText("Disconnected");
  await control().githubSuspend({ ...webhookTarget(baseURL), suspended: false });
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId("github-status")).toHaveText("Connected", { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
});

test("the webhook refuses anything not signed by GitHub, and the connect route needs a session", async ({
  baseURL,
  playwright,
}) => {
  const anon = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const body = JSON.stringify({ action: "deleted", installation: { id: 1001 } });
  const unsigned = await anon.post("/api/github/webhook", {
    data: body,
    headers: { "x-github-event": "installation" },
  });
  expect(unsigned.status()).toBe(401);
  const wrong = await anon.post("/api/github/webhook", {
    data: body,
    headers: { "x-github-event": "installation", "x-hub-signature-256": "sha256=" + "0".repeat(64) },
  });
  expect(wrong.status()).toBe(401);
  const connect = await anon.post("/api/github/connect", { data: { installationId: "1001" } });
  expect([401, 403]).toContain(connect.status());
  for (const path of ["install", "find", "repositories?installation=1001"]) {
    const res = await anon.get(`/api/github/${path}`, { maxRedirects: 0 });
    expect(res.status(), path).toBe(401);
  }
  await anon.dispose();
});

test("keyboard: the install action is reachable by Tab and has a visible focus ring", async ({ page }) => {
  await page.goto("/integrations");
  const install = page.getByRole("link", { name: "Connect with GitHub" });
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    if (await install.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(install).toBeFocused();
  const outline = await install.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).not.toBe("none");
});

test.describe("a site that is not set up", () => {
  test.beforeEach(() => withDb((sql) => sql`delete from settings where key = 'site.profile'`));
  test.afterEach(() => withDb(setUpMockSite));

  test("the form takes a layout to start from, names what is wrong, and reads the posts", async ({
    page,
  }, info) => {
    await control().githubInstallation({ id: 1001, login: "example-org", repositories: ["example-blog"] });
    await connect(page);
    await expect(page.getByText("No posts were read yet.").first()).toBeVisible();
    await expect(page.getByTestId("site-status")).toHaveText("Not set up");
    await page.getByLabel("Start from").selectOption("hugo");
    await page.getByRole("button", { name: "Save the setup" }).click();
    const address = page.getByLabel("Address of the site");
    await expect(address).toBeFocused();
    await expect(page.locator("#site-siteUrl-error")).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/site-setup-form-${info.project.name}.png`, fullPage: true });

    await address.fill("https://blog.example.com");
    await page.getByLabel("Description", { exact: true }).fill("summary");
    await page.getByLabel("Cover image", { exact: true }).fill("cover.image");
    await page.getByLabel("Text for the cover image").fill("cover.alt");
    await page.keyboard.press("Enter");
    // The message stands twice in the page: once to see, once for screen readers.
    await expect(page.getByText("Setup saved. 2 posts read.").first()).toBeVisible();
    await expect(page.getByTestId("site-status")).toHaveText("Set up");
    expect(await seriousViolations(page)).toEqual([]);
    await page.screenshot({ path: `test-results/site-setup-done-${info.project.name}.png`, fullPage: true });
    await page.goto("/posts");
    await expect(page.getByRole("link", { name: "First harvest" }).first()).toBeVisible();

    // Changing it later: the form opens with what is stored, and Cancel leaves it alone.
    await page.goto("/integrations");
    await page.getByRole("button", { name: "Change the setup" }).click();
    await expect(page.getByLabel("Post files")).toHaveValue("content/posts/{slug}.md");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "Change the setup" })).toBeVisible();
  });
});

test("categories and tags: add, refuse a second one, rename, remove, and they stay", async ({
  page,
}, info) => {
  await connect(page);
  const card = page.getByTestId("app-list").getByRole("listitem").filter({ hasText: "Gridora" });
  const dialog = page.getByRole("dialog");
  const open = () => card.getByRole("button", { name: "Edit the categories and tags of Gridora" }).click();
  await expect(card.getByText("None yet")).toBeVisible();
  await open();
  await expect(dialog.getByText("No categories yet.")).toBeVisible();

  const category = dialog.getByLabel("New category");
  for (const name of ["Guides", "Announcements"]) {
    await category.fill(name);
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("button", { name: `Rename ${name}` })).toBeVisible();
    await expect(category).toBeFocused();
    await expect(category).toHaveValue("");
  }
  await category.fill("guides");
  await dialog.getByRole("button", { name: "Add category" }).click();
  await expect(dialog.getByText('There is already a category "Guides".')).toBeVisible();
  await dialog.getByLabel("New tag").fill("Discounts");
  await dialog.getByRole("button", { name: "Add tag" }).click();
  await expect(dialog.getByRole("button", { name: "Rename Discounts" })).toBeVisible();

  await dialog.getByRole("button", { name: "Rename Guides" }).click();
  await dialog.getByLabel("New name for Guides").fill("How to");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Rename How to" })).toBeFocused();
  await dialog.getByRole("button", { name: "Remove Announcements" }).click();
  await expect(dialog.getByText("Announcements", { exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(card.getByText("1 category, 1 tag")).toBeVisible();

  for (const theme of THEMES) {
    await openInTheme(page, "/integrations", theme);
    await expect(card.getByText("1 category, 1 tag")).toBeVisible();
    await open();
    await expect(dialog.getByText("How to", { exact: true })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/app-terms-${theme}-${info.project.name}.png` });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
  await card.screenshot({ path: `test-results/app-terms-card-${info.project.name}.png` });
});
