import { expect, test, type Page } from "@playwright/test";
import { AI_TOOLS } from "../apps/web/src/lib/ai-tools";
import { connectionsText as c } from "../apps/web/src/lib/connections-text";
import { toolsText as t } from "../apps/web/src/lib/tools-text";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";

// The signed-in member is the Owner. Needs nothing but the web app and its database.
const PATH = "/developers/mcp";
const SCRIPTS = "/developers/api/scripts";

const PEOPLE = ["mcp-writer@example.com", "mcp-viewer@example.com"];

const clean = () =>
  withDb(async (sql) => {
    await sql`delete from tool_connections`;
    await sql`delete from members where email = any(${PEOPLE})`;
    await sql`delete from access_tokens`;
    await sql`delete from oauth_grants`;
    await sql`delete from settings where key = 'tools.access'`;
  });
test.beforeEach(async () => {
  await clean();
  await withDb(
    (sql) => sql`insert into members (email, name, role_id)
      select ${PEOPLE[0]!}, 'Wendy Example', id from roles where built_in_key = 'writer'
      union all select ${PEOPLE[1]!}, 'Vera Example', id from roles where built_in_key = 'viewer'`,
  );
});
test.afterAll(clean);

const allowEveryone = () =>
  withDb(
    (sql) =>
      sql`insert into settings (key, value)
          values ('tools.access', ${sql.json({ access: "everyone", readOnly: false, publishing: false })})
          on conflict (key) do update set value = excluded.value`,
  );

const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** The text to copy; its button carries the same words. */
const copyField = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });

async function looksRight(page: Page, state: string) {
  expect(await fits(page), `${state} fits the width`).toBe(true);
  // From the top: a button half under the sticky header would count as too small to tap.
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await seriousViolations(page), state).toEqual([]);
}

const settingRadio = (page: Page, label: string) =>
  page.getByRole("radio", { name: new RegExp(`^${label}`) });

test("fresh Studio: tools are off, and the Owner turns them on", async ({ page }) => {
  for (const theme of THEMES) {
    await openInTheme(page, PATH, theme);
    await expect(page.getByRole("form", { name: t.settingsHeading })).toContainText(t.settingsOff);
    await expect(page.getByRole("button", { name: c.create })).toHaveCount(0);
    await looksRight(page, `off, ${theme}`);
  }
  await settingRadio(page, t.accessEveryone).check();
  await page.getByRole("button", { name: t.save }).click();
  await expect(page.getByRole("button", { name: c.create })).toBeVisible();
  await page.reload();
  await expect(settingRadio(page, t.accessEveryone)).toBeChecked();
  await expect(page.getByRole("region", { name: c.ownHeading })).toContainText(c.ownEmpty);
});

test("the Owner chooses which roles and people may create their own", async ({ page }) => {
  await allowEveryone();
  for (const theme of THEMES) {
    await openInTheme(page, PATH, theme);
    await settingRadio(page, t.accessChosen).check();
    await looksRight(page, `chosen, ${theme}`);
  }
  await page.getByRole("button", { name: t.save }).click();
  await expect(page.getByText(t.chosenNobody)).toBeVisible();
  await page.getByRole("checkbox", { name: /^Editor/ }).check();
  await page.getByRole("checkbox", { name: /^Wendy Example/ }).check();
  await page.getByRole("button", { name: t.save }).click();
  await expect(page.getByText(t.saved, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("checkbox", { name: /^Editor/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /^Wendy Example/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /^Vera Example/ })).not.toBeChecked();
});

test("the Owner creates connections for two people, step by step, and each gets another code", async ({
  page,
  baseURL,
  request,
}, testInfo) => {
  // One theme for each width: together the two runs see every step in both.
  const theme = testInfo.project.name.endsWith("dark") ? "dark" : "light";
  await allowEveryone();
  await openInTheme(page, PATH, theme);
  await page.getByRole("button", { name: c.create }).click();
  const dialog = page.getByRole("dialog");
  const next = dialog.getByRole("button", { name: c.next, exact: true });
  await dialog.getByRole("radio", { name: new RegExp(`^${c.whoPeople}`) }).check();
  await next.click();
  await expect(dialog.getByRole("alert")).toBeInViewport();
  for (const name of [/^Wendy Example/, /^Vera Example/])
    await dialog.getByRole("checkbox", { name }).check();
  await looksRight(page, `who, ${theme}`);
  await next.click();
  await expect(dialog.getByRole("heading", { name: c.whatHeading })).toBeFocused();
  // A Viewer neither writes nor works with docs, and both are chosen at first.
  await expect(dialog.getByText(c.noEffectFor("Vera Example"))).toHaveCount(2);
  await looksRight(page, `what, ${theme}`);
  await next.click();
  await expect(dialog.getByRole("listitem").filter({ hasText: "Vera Example" })).not.toContainText(
    "Write drafts",
  );
  await looksRight(page, `check, ${theme}`);
  await dialog.getByRole("button", { name: c.submit(2) }).click();
  await expect(dialog.getByRole("heading", { name: c.codesHeading(2) })).toBeVisible();
  await looksRight(page, `codes, ${theme}`);
  const lines = await Promise.all(
    ["Wendy Example", "Vera Example"].map((name) => copyField(page, c.commandFor(name)).inputValue()),
  );
  const start = `claude mcp add --transport http pressizo ${baseURL}/mcp/`;
  for (const line of lines) expect(line.startsWith(start)).toBe(true);
  const codes = lines.map((line) => line.slice(start.length));
  expect(new Set(codes).size).toBe(2);
  // The address asks for a sign-in and says no more.
  expect((await request.post(`/mcp/${codes[0]}`, { data: {} })).status()).toBe(401);
  await dialog.getByRole("button", { name: c.done }).click();
  await expect(page.getByRole("list", { name: c.othersHeading }).getByRole("listitem")).toHaveCount(2);
  // Focus goes back to the button, which scrolls the page. The look at it starts after that.
  await expect(page.getByRole("button", { name: c.create })).toBeFocused();
  await looksRight(page, `list of others, ${theme}`);
});

test("a connection for oneself, with the keyboard, then pause, change and end", async ({ page, baseURL }) => {
  await allowEveryone();
  await page.goto(PATH);
  await page.getByRole("button", { name: c.create }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: new RegExp(`^${c.whoMe}`) }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("heading", { name: c.whatHeading })).toBeFocused();
  await dialog.getByLabel(c.nameLabel).fill("Claude Code");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("heading", { name: c.checkHeading(1) })).toBeFocused();
  await dialog.getByRole("button", { name: c.submit(1) }).focus();
  await page.keyboard.press("Enter");
  await expect(copyField(page, c.commandFor("Claude Code"))).toHaveValue(
    new RegExp(`${baseURL}/mcp/[a-z0-9]{16}$`),
  );
  // The picker works with the keyboard too: type the first letters, then Enter.
  const picker = dialog.getByRole("combobox", { name: c.toolLabel });
  await picker.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option")).toHaveCount(AI_TOOLS.length);
  await page.keyboard.type("Codex");
  await expect(page.getByRole("option", { name: "Codex", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picker).toHaveText("Codex");
  await expect(copyField(page, c.commandFor("Codex"))).toHaveValue(
    new RegExp(`^codex mcp add pressizo --url ${baseURL}/mcp/[a-z0-9]{16}$`),
  );
  if (new URL(baseURL!).hostname === "localhost") {
    await picker.press("Enter");
    await page.getByRole("option", { name: "ChatGPT" }).click();
    await expect(dialog.getByText(t.localNote(new URL(baseURL!).host, "ChatGPT"))).toBeVisible();
  }
  await page.keyboard.press("Escape");

  const row = page.getByRole("list", { name: c.ownHeading }).getByRole("listitem").first();
  await expect(row).toContainText("Claude Code");
  await row.getByRole("button", { name: c.showLabel("Claude Code", null) }).click();
  await expect(copyField(page, c.commandFor("Claude Code"))).toBeVisible();
  for (const tool of AI_TOOLS) {
    await row.getByRole("combobox", { name: c.toolLabel }).click();
    await page.getByRole("option", { name: tool.name, exact: true }).click();
    await looksRight(page, `own, with its code, ${tool.name}`);
  }
  await row.getByRole("button", { name: c.pauseLabel("Claude Code", null) }).click();
  await expect(row).toContainText(c.paused);
  await row.getByRole("button", { name: c.changeLabel("Claude Code", null) }).click();
  await dialog.getByRole("checkbox", { name: /^Write/ }).uncheck();
  await looksRight(page, "change");
  await dialog.getByRole("button", { name: c.save }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).not.toContainText("Write drafts");
  await row.getByRole("button", { name: c.endLabel("Claude Code", null) }).click();
  await dialog.getByRole("button", { name: c.endConfirm }).click();
  await expect(page.getByRole("region", { name: c.ownHeading })).toContainText(c.ownEmpty);
});

test("the old address leads to the two pages, and Scripts sends an Owner to the setting", async ({
  page,
}) => {
  await page.goto("/api-and-mcp");
  await expect(page).toHaveURL(/\/developers\/mcp$/);
  // A page that streams in holds a hidden copy for a moment.
  await expect(page.locator("h1:visible")).toHaveText(t.mcpTitle);
  await page.goto("/api-and-mcp/website?app=paper-boat");
  await expect(page).toHaveURL(/\/developers\/api\?app=paper-boat$/);
  await expect(page.locator("h1:visible")).toHaveText(t.apiTitle);
  for (const theme of THEMES) {
    await openInTheme(page, SCRIPTS, theme);
    await expect(page.getByRole("heading", { name: t.tokensOffTitle })).toBeVisible();
    await looksRight(page, `tokens off, ${theme}`);
  }
  await page.getByRole("link", { name: t.openMcp }).click();
  await expect(page.getByRole("form", { name: t.settingsHeading })).toBeVisible();
});

test("a token is made with the keyboard, shown once, works, and stops when it is ended", async ({
  page,
  request,
}) => {
  await allowEveryone();
  await page.goto(SCRIPTS);
  await page.getByRole("button", { name: t.create }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: /^Read/ })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: /^Publish/ })).not.toBeChecked();
  await looksRight(page, "create dialog");
  await dialog.getByLabel(t.nameLabel).focus();
  await page.keyboard.type("Nightly report");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);

  const token = await copyField(page, t.onceLabel).inputValue();
  expect(token).toMatch(/^ivz_pat_/);
  await looksRight(page, "token shown once");
  const description = await page.request.get(
    (await page.getByRole("link", { name: t.description }).getAttribute("href"))!,
  );
  expect(await description.json()).toHaveProperty("openapi");
  const me = () => request.get("/api/v1/me", { headers: { authorization: `Bearer ${token}` } });
  expect((await me()).status()).toBe(200);

  await page.reload();
  await expect(copyField(page, t.onceLabel)).toHaveCount(0);
  expect(await page.content()).not.toContain(token);
  const row = page.getByRole("list", { name: t.tokensHeading }).getByRole("listitem");
  await expect(row).toContainText("Nightly report");
  await expect(row).toContainText(t.tokenMark(token.slice(-4)));
  await looksRight(page, "with a token");

  await row.getByRole("button", { name: t.endLabel("Nightly report", null) }).focus();
  await page.keyboard.press("Enter");
  const ask = page.getByRole("dialog", { name: t.endTitle("Nightly report") });
  await ask.getByRole("button", { name: t.end }).focus();
  await page.keyboard.press("Enter");
  // The list is out of reach while the dialog is open, so its absence alone does not say that the token has ended.
  await expect(ask).toHaveCount(0);
  await expect(page.getByRole("list", { name: t.tokensHeading })).toHaveCount(0);
  expect((await me()).status()).toBe(401);
});

test("a failed request keeps what was typed", async ({ page }) => {
  await allowEveryone();
  await page.goto(SCRIPTS);
  await page.getByRole("button", { name: t.create }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(t.nameLabel).fill("Nightly report");
  await page.route("**/api/tools/tokens", (route) => route.abort());
  await dialog.getByRole("button", { name: t.createSubmit }).click();
  await expect(dialog.getByRole("alert")).toHaveText(t.noNetwork);
  await expect(dialog.getByLabel(t.nameLabel)).toHaveValue("Nightly report");
});
