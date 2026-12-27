import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";
import { resetSignInLimits, signInThroughUi } from "./signin-helpers";

/**
 * Settings, Backup, against the worker, Postgres and the S3 storage of the test stack. The tests build on each other:
 * the storage of the first holds the copies of the next.
 */
test.describe.configure({ mode: "serial" });

const S3 = new URL(process.env.S3_ENDPOINT ?? "http://localhost:9000");
const BUCKET = "studio-backups";
const KEYS = {
  accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "",
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "",
};
const AUTH_FILE = "e2e/.auth/owner.json";
const TABS = ["schedule", "storage", "retention", "executions"];

const clean = () =>
  withDb(async (sql) => {
    await sql`delete from backup_executions`;
    await sql`delete from backup_storages`;
    await sql`delete from settings where key = 'backup' or key like 'backup.%'`;
  });

test.beforeAll(async () => {
  await clean();
  const require = createRequire(new URL("../packages/core/package.json", import.meta.url));
  const { S3Client, CreateBucketCommand } =
    require("@aws-sdk/client-s3") as typeof import("@aws-sdk/client-s3");
  const client = new S3Client({
    endpoint: S3.origin,
    region: "us-east-1",
    forcePathStyle: true,
    credentials: KEYS,
  });
  await client.send(new CreateBucketCommand({ Bucket: BUCKET })).catch((error: Error) => {
    if (!/BucketAlready/.test(error.name)) throw error;
  });
  client.destroy();
});
test.afterAll(clean);

async function open(page: Page, tab: string) {
  await page.goto(`/settings/backup/${tab}`);
  await page.waitForLoadState("networkidle");
}
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });

test("Backup is a part of Settings, each section on its own tab", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Backup" }).click();
  await page.waitForURL("**/settings/backup/schedule");
  await expect(page.getByRole("heading", { name: "No backup yet" })).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Backup" });
  for (const [name, path, shows] of [
    ["S3 storage", "storage", "No S3 storage yet"],
    ["Retention", "retention", "Local backups"],
    ["Executions", "executions", "No executions yet"],
    ["Schedule", "schedule", "Scheduled backups are enabled."],
  ] as const) {
    await tabs.getByRole("link", { name }).click();
    await page.waitForURL(`**/settings/backup/${path}`);
    await expect(page.getByText(shows, { exact: true })).toBeVisible();
    await expect(tabs.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
  }
});

test("the schedule takes a cron expression, refuses nonsense and can be turned off", async ({ page }) => {
  await open(page, "schedule");
  const frequency = page.getByLabel("Frequency");
  await frequency.fill("often");
  await button(page, "Save changes").click();
  await expect(frequency).toHaveAttribute("aria-invalid", "true");
  await frequency.fill("15 4 * * *");
  await button(page, "Save changes").click();
  await expect(page.getByText(/Next run: (today|tomorrow), 04:15\./)).toBeVisible();
  await button(page, "Disable backup").click();
  await expect(page.getByRole("heading", { name: "Backup is disabled" })).toBeVisible();
  await button(page, "Enable backup").click();
  await expect(page.getByRole("heading", { name: "No backup yet" })).toBeVisible();
});

test("a storage is saved only after it answered", async ({ page }) => {
  await open(page, "storage");
  await button(page, "New storage").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Test storage");
  await dialog.getByLabel("Protocol").selectOption(S3.protocol.replace(":", ""));
  await dialog.getByLabel("Host").fill(S3.hostname);
  await dialog.getByLabel("Port").fill(S3.port);
  await dialog.getByLabel("Bucket").fill("not-there");
  await dialog.getByLabel("Region").fill("us-east-1");
  await dialog.getByLabel("Access Key").fill(KEYS.accessKeyId);
  await dialog.getByLabel("Secret Key").fill(KEYS.secretAccessKey);
  await button(page, "Validate Connection & Continue").click();
  await expect(dialog.getByText("The bucket not-there does not exist there")).toBeVisible();
  await expect(dialog.getByLabel("Bucket")).toBeFocused();
  await dialog.getByLabel("Bucket").fill(BUCKET);
  await button(page, "Validate Connection & Continue").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Usable", { exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /Test storage/ })).toBeChecked();
  await expect(page.getByText("Upload to S3 is disabled.")).toBeVisible();
  await button(page, "Enable S3").click();
  await expect(page.getByText("Upload to S3 is enabled.")).toBeVisible();

  await button(page, "Validate Test storage").click();
  await expect(page.getByText("Test storage is usable.", { exact: true })).toBeVisible();
  // The keys never come back to the page.
  await button(page, "Edit Test storage").click();
  await expect(page.getByLabel("Access Key")).toHaveValue("");
  expect(await page.content()).not.toContain(KEYS.secretAccessKey);
});

test("Back up now shows the result by itself, and the backup can be downloaded", async ({ page }) => {
  await open(page, "schedule");
  await button(page, "Back up now").click();
  await page.waitForURL("**/settings/backup/executions");
  await expect(page.getByRole("cell", { name: "Success" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Last backup just now" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "This server, Test storage" })).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: /^Download the backup from today/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^studio-\d{8}-\d{6}\.tar\.gz$/);
  await button(page, /^Details of the backup/).click();
  await expect(page.getByRole("dialog").getByText(/^studio-\d{8}-\d{6}\.dump$/)).toBeVisible();
});

test("the limits are kept and wrong ones are refused", async ({ page }) => {
  await open(page, "retention");
  const keep = page.getByLabel("Backups to keep");
  await expect(keep).toHaveCount(2);
  await keep.first().fill("-1");
  await button(page, "Save changes").click();
  await expect(keep.first()).toHaveAttribute("aria-invalid", "true");
  await keep.first().fill("7");
  await button(page, "Save changes").click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await open(page, "retention");
  await expect(keep.first()).toHaveValue("7");
});

for (const theme of THEMES) {
  test(`every tab and dialog is accessible and fits the screen (${theme})`, async ({ page }) => {
    test.slow();
    const check = async (what: string) => {
      expect(await seriousViolations(page), what).toEqual([]);
      const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      expect(fits, `${what} scrolls sideways`).toBe(true);
    };
    for (const tab of TABS) {
      await openInTheme(page, `/settings/backup/${tab}`, theme);
      await page.waitForLoadState("networkidle");
      await check(tab);
    }
    for (const name of [/^Details of the backup/, /^Delete the backup/, "Import backup"]) {
      await button(page, name).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await check(String(name));
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
      await expect(button(page, name)).toBeFocused();
    }
    await open(page, "storage");
    await button(page, "New storage").click();
    await check("New storage");
  });
}

test("importing a backup brings its state back and signs everybody in again", async ({ page }) => {
  test.slow();
  await withDb((sql) => sql`insert into settings (key, value) values ('e2e.import_marker', '"after"')`);
  await open(page, "executions");
  await button(page, /^Details of the backup/).click();
  const file = await page
    .getByRole("dialog")
    .getByText(/^studio-\d{8}-\d{6}\.dump$/)
    .textContent();
  await page.keyboard.press("Escape");

  await button(page, "Import backup").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("File path on the server").fill("../outside.dump");
  await button(page, "Check file").click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("File path on the server").fill(`postgres/${file}`);
  await button(page, "Check file").click();
  await expect(dialog.getByText("This replaces posts")).toBeVisible();
  await expect(button(page, "Restore backup")).toBeDisabled();
  await dialog.getByLabel("Type RESTORE to confirm").fill("RESTORE");
  await button(page, "Restore backup").click();
  await expect(dialog.getByText("The backup is restored. Sign in again.")).toBeVisible({ timeout: 60_000 });
  expect(await withDb((sql) => sql`select 1 from settings where key = 'e2e.import_marker'`)).toHaveLength(0);

  await dialog.getByRole("link", { name: "Go to sign in" }).click();
  await resetSignInLimits();
  await signInThroughUi(page);
  // Every session ended, so the specs after this one need the new one.
  await page.context().storageState({ path: AUTH_FILE });
  await open(page, "executions");
  await expect(page.getByRole("cell", { name: "Success" })).toHaveCount(2); // the state before is backed up first
});

test("a deleted backup leaves the list, with its copies when asked", async ({ page }) => {
  await open(page, "executions");
  const rows = page.getByRole("button", { name: /^Delete the backup/ });
  const before = await rows.count();
  await rows.last().click();
  await page.getByRole("checkbox", { name: "Also delete the copy in Test storage" }).check();
  await button(page, "Delete backup").click();
  await expect(rows).toHaveCount(before - 1);
});
