import { expect, test } from "@playwright/test";
import { withDb } from "./db";
import { THEMES, openInTheme, seriousViolations } from "./axe";

// Writer's navigation, from specs/access-control "Writer": tasks, docs, posts, drafts, files, calendar, and the
// social draft pages (Compose, Queue, Content plan), plus the pages every member has: Home, API, MCP and Settings.
const WRITER_NAV = [
  "Home",
  "Tasks",
  "Docs",
  "Content plan",
  "Calendar",
  "Files",
  "Posts",
  "Social posts",
  "Compose",
  "Queue",
  "API",
  "MCP",
  "Settings",
];

async function navLabels(page: import("@playwright/test").Page) {
  const nav = page.locator("#studio-nav");
  return nav.getByRole("link").allInnerTexts();
}

test("the Owner previews as Writer: banner, Writer navigation, no workspace pages, then exits", async ({
  page,
}) => {
  await page.goto("/team/roles");
  const writer = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Writer" }) });
  await writer.getByRole("button", { name: "Preview as Writer" }).click();
  await page.waitForURL((url) => url.pathname === "/");

  const banner = page.locator("[data-preview-banner]");
  await expect(banner).toContainText("Previewing as Writer");
  await expect(banner.getByRole("button", { name: "Exit preview" })).toBeVisible();

  // The banner wraps instead of overflowing on a phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // The navigation is the Writer's, nothing more.
  const desktop = (page.viewportSize()?.width ?? 0) >= 1024;
  if (desktop) {
    const labels = (await navLabels(page)).map((l) => l.trim());
    expect(labels).toEqual(WRITER_NAV);
  }

  // Workspace pages are denied by the server, not just hidden.
  await page.goto("/team/roles");
  await expect(page.getByRole("heading", { name: /You can't open the Roles page/ })).toBeVisible();
  await page.goto("/team");
  await expect(page.getByRole("heading", { name: /You don't have access to this page/ })).toBeVisible();
  // The refused page request is in the activity log.
  const logged = await withDb(
    (sql) =>
      sql`select actor_email, details from activity_log where action = 'access.refused' and target_label = 'GET /team' order by id desc limit 1`,
  );
  expect(logged[0]).toMatchObject({ actor_email: "owner@example.com" });
  // Team opens for either permission, because Roles is a tab of it: the log names both.
  expect(logged[0]!.details).toMatchObject({
    permission: "workspace.members or workspace.roles",
    status: 403,
  });
  await expect(banner).toContainText("Previewing as Writer");

  // Settings shows what the Writer role holds, and none of the Owner's own details can be changed meanwhile.
  await page.goto("/settings");
  await expect(page.locator("section[aria-labelledby=access]")).toContainText("Writer");
  await expect(page.getByText("You are previewing a role, so nothing here can be changed.")).toBeVisible();
  for (const name of ["Upload picture", "Save name", "Save company name", "Email me a code"])
    await expect(page.getByRole("button", { name })).toHaveCount(0);

  await banner.getByRole("button", { name: "Exit preview" }).click();
  await page.waitForURL((url) => url.pathname === "/team/roles");
  await expect(page.locator("[data-preview-banner]")).toHaveCount(0);
  await expect(page.locator("h1")).toHaveText("Roles");
});

for (const theme of THEMES) {
  test(`the preview banner has no serious accessibility violations in ${theme}`, async ({ page }) => {
    await page.goto("/team/roles");
    const writer = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Writer" }) });
    await writer.getByRole("button", { name: "Preview as Writer" }).click();
    await page.waitForURL((url) => url.pathname === "/");
    await openInTheme(page, "/posts", theme);
    await expect(page.locator("[data-preview-banner]")).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await page.locator("[data-preview-banner]").getByRole("button", { name: "Exit preview" }).click();
    await page.waitForURL((url) => url.pathname === "/team/roles");
  });
}
