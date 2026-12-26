import { expect, test } from "@playwright/test";
import { PERMISSIONS } from "../packages/core/src/rbac/permissions";
import { withDb } from "./db";
import { THEMES, openInTheme, seriousViolations } from "./axe";

const ROLE = "Reviewer";
const PEOPLE = ["ada-roles@example.com", "grace-roles@example.com"];

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from sessions where member_id in (select id from members where email = any(${PEOPLE}))`;
    await sql`delete from members where email = any(${PEOPLE})`;
    await sql`delete from roles where name in (${ROLE}, ${ROLE + " plus"}) and built_in_key is null`;
  });
}

test.beforeEach(clean);
test.afterAll(clean);

test("create a custom role, then a delete is refused while two people hold it and names them", async ({
  page,
}) => {
  await page.goto("/team/roles");
  await expect(page.locator("h1")).toHaveText("Roles");

  // Only Owner is fixed. A starting role such as Writer is an ordinary, editable role.
  const owner = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Owner" }) });
  await expect(owner.getByText("Fixed", { exact: true })).toBeVisible();
  await expect(owner.getByRole("button", { name: /Edit|Delete/ })).toHaveCount(0);
  await expect(owner.getByText("1 person")).toBeVisible();
  const writer = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Writer" }) });
  await expect(writer.getByText("Starting role", { exact: true })).toBeVisible();
  await expect(writer.getByRole("button", { name: "Edit role" })).toBeVisible();

  // Every permission is listed, grouped, with a sentence.
  await writer.getByText(/of \d+ permissions/).click();
  for (const group of ["Blog", "Social", "Workspace"]) {
    await expect(writer.getByRole("heading", { name: group })).toBeVisible();
  }
  await expect(writer.getByText("Make visible, schedule and edit live posts.")).toBeVisible();

  // Create.
  await page.getByRole("button", { name: "New role" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Role name").fill(ROLE);
  await dialog.getByLabel(/View posts and files/).check();
  await dialog.getByLabel(/Approve or send back/).check();
  await dialog.getByRole("button", { name: "Create role" }).click();
  await expect(page.getByText(`${ROLE} created.`, { exact: true })).toBeVisible();
  const row = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: ROLE, exact: true }) });
  await expect(row.getByText("Custom", { exact: true })).toBeVisible();
  await expect(row.getByText("0 people")).toBeVisible();

  // Edit.
  await row.getByRole("button", { name: "Edit role" }).click();
  await dialog.getByLabel(/Upload files/).check();
  await dialog.getByRole("button", { name: "Save role" }).click();
  await expect(page.getByText(`${ROLE} saved.`, { exact: true })).toBeVisible();
  await expect(row.getByText(`3 of ${PERMISSIONS.length} permissions`)).toBeVisible();

  // An edited role is the one in the invite form: same list everywhere.
  await page.goto("/team");
  await page.getByRole("button", { name: "Invite someone" }).click();
  await dialog.getByRole("combobox", { name: "Role" }).click();
  await expect(page.getByRole("option", { name: ROLE, exact: true })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.goto("/team/roles");

  // Two people hold it: delete is refused and names them.
  await withDb(async (sql) => {
    const [r] = await sql`select id from roles where name = ${ROLE}`;
    await sql`insert into members (email, name, role_id) values (${PEOPLE[0]}, 'Ada Example', ${r!.id}), (${PEOPLE[1]}, 'Grace Example', ${r!.id})`;
  });
  await page.reload();
  await row.getByRole("button", { name: `Delete role ${ROLE}` }).click();
  await dialog.getByRole("button", { name: "Delete role", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "This role is in use by Ada Example and Grace Example. Move them to another role first.",
  );
  await page.keyboard.press("Escape");
  await expect(row).toBeVisible();

  // Moved to another role, the delete goes through.
  await withDb(async (sql) => {
    await sql`update members set role_id = (select id from roles where built_in_key = 'viewer') where email = any(${PEOPLE})`;
  });
  await page.reload();
  await row.getByRole("button", { name: `Delete role ${ROLE}` }).click();
  await dialog.getByRole("button", { name: "Delete role", exact: true }).click();
  await expect(page.getByText(`${ROLE} deleted.`, { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: ROLE, exact: true })).toHaveCount(0);
});

test("Roles is a tab of Team, and the old address leads there", async ({ page }) => {
  await page.goto("/roles");
  await expect(page).toHaveURL(/\/team\/roles$/);
  const tabs = page.getByRole("navigation", { name: "Parts of Team" });
  await expect(tabs.getByRole("link", { name: "Roles" })).toHaveAttribute("aria-current", "page");
  await tabs.getByRole("link", { name: "Members" }).click();
  await expect(page).toHaveURL(/\/team$/);
  await expect(page.locator("h1")).toHaveText("Team");
});

test("each role shows its whole number of people beside the buttons, at every width", async ({ page }) => {
  for (const width of [390, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/team/roles");
    const counts = page.getByText(/^\d+ (person|people)$/);
    await expect(counts.first()).toBeVisible();
    const cut = await counts.evaluateAll((list) =>
      list
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline")
        .map((el) => el.closest("li")?.querySelector("h2")?.textContent),
    );
    expect(cut, `cut off at ${width}px`).toEqual([]);
  }
});

for (const theme of THEMES) {
  test(`Roles has no serious accessibility violations in ${theme}`, async ({ page }) => {
    await openInTheme(page, "/team/roles", theme);
    expect(await seriousViolations(page)).toEqual([]);
  });
}
