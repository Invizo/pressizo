import { expect, test, type Page } from "@playwright/test";
import { blogFileName } from "../packages/core/src/media/names";
import { jpegWithGps, noisyImage, smallPng } from "../packages/core/src/media/testing";
import { withDb } from "./db";
import { THEMES, openInTheme, seriousViolations } from "./axe";

const PNG = await smallPng();

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from social_posts where main_text like 'e2e files%'`;
    await sql`delete from posts where app_slug = 'filesapp'`;
    await sql`delete from media`;
    await sql`delete from apps where slug = 'filesapp'`;
  });
}

test.beforeEach(async ({ page }) => {
  await clean();
  await withDb((sql) => sql`insert into apps (slug, name) values ('filesapp', 'Files App')`);
  void page;
});
test.afterAll(clean);

async function upload(page: Page, name: string, mimeType: string, buffer: Buffer) {
  await page.getByRole("button", { name: "Upload files" }).click();
  await page.locator("#upload-files").setInputFiles({ name, mimeType, buffer });
}

/** The dialog closes by itself once the file is in, and a notice says so. */
async function uploaded(page: Page) {
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText("File added", { exact: true }).first()).toBeVisible();
}

test("empty library says so, then an upload appears, in both themes and without overflow", async ({
  page,
}) => {
  for (const theme of THEMES) {
    await openInTheme(page, "/files", theme);
    await expect(page.locator("h1:visible")).toHaveText("Files");
    await expect(page.getByRole("heading", { name: "No files yet" })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  }
  await upload(page, "launch-photo.png", "image/png", PNG);
  await uploaded(page);
  await expect(page.locator(`[data-testid="file-grid"]:visible`)).toContainText("launch-photo.png");
  await expect(page.locator(`[data-testid="file-grid"]:visible`)).toContainText("Not used yet");
  expect(await seriousViolations(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole("link", { name: "List" }).click();
  await expect(page.locator(`[data-testid="file-list"]:visible`)).toContainText("launch-photo.png");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("an uploaded picture is drawn from storage, and a video may load from there and from nowhere else", async ({
  page,
}) => {
  const failed: string[] = [];
  page.on("requestfailed", (r) => {
    if (r.resourceType() === "image") failed.push(`${r.url().split("?")[0]} ${r.failure()?.errorText}`);
  });
  await page.goto("/files");
  await upload(page, "launch-photo.png", "image/png", PNG);
  await uploaded(page);
  const picture = page.locator(`[data-testid="file-grid"]:visible img`).first();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  expect(failed).toEqual([]);

  // The browser's own answer: a refused address reports a violation, an allowed one asks the server and gets no file.
  const refused = (url: string) =>
    page.evaluate(
      (src) =>
        new Promise<boolean>((resolve) => {
          document.addEventListener("securitypolicyviolation", () => resolve(true), { once: true });
          const video = document.createElement("video");
          video.addEventListener("error", () => setTimeout(() => resolve(false), 0));
          video.src = src;
        }),
      url,
    );
  const storage = new URL(await picture.evaluate((img: HTMLImageElement) => img.src)).origin;
  expect(await refused(`${storage}/no-such-video.mp4`)).toBe(false);
  expect(await refused("https://media.example.com/video.mp4")).toBe(true);
});

test("a file that is not an image is rejected with the plain message", async ({ page }) => {
  await page.goto("/files");
  await upload(page, "photo.jpg", "image/jpeg", Buffer.from("MZ this is a program, not a picture"));
  await expect(page.getByRole("alert")).toHaveText("This file is not a supported image or video");
});

test("a file goes in without an app, and the dialog stays open only while something went wrong", async ({
  page,
}) => {
  await page.goto("/files");
  await page.getByRole("button", { name: "Upload files" }).click();
  await expect(page.getByRole("dialog").getByRole("combobox")).toHaveCount(0);
  await page.locator("#upload-files").setInputFiles([
    { name: "good.png", mimeType: "image/png", buffer: PNG },
    { name: "bad.png", mimeType: "image/png", buffer: Buffer.from("MZ not a picture") },
  ]);
  const rows = page.getByTestId("upload-row");
  await expect(rows.nth(0)).toContainText("Added");
  await expect(rows.nth(1)).toContainText("This file is not a supported image or video");
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);

  // The next file that goes in closes it, and an opened dialog starts empty.
  await page
    .locator("#upload-files")
    .setInputFiles({ name: "second.png", mimeType: "image/png", buffer: PNG });
  await uploaded(page);
  await page.getByRole("button", { name: "Upload files" }).click();
  await expect(rows).toHaveCount(0);
  await page.keyboard.press("Escape");

  expect(await withDb((sql) => sql`select app_slug from media order by created_at`)).toEqual([
    { app_slug: null },
    { app_slug: null },
  ]);
  // Without a file of one app there is nothing to filter by app.
  await expect(page.locator("#files-app")).toHaveCount(0);
  await withDb((sql) => sql`update media set app_slug = 'filesapp' where file_name = 'good.png'`);
  await page.reload();
  await page.locator("#files-app").selectOption({ label: "Files App" });
  await page.getByRole("button", { name: "Apply filters" }).click();
  const grid = page.locator(`[data-testid="file-grid"]:visible`);
  await expect(grid).toContainText("good.png");
  await expect(grid).not.toContainText("second.png");
});

test("a long upload shows progress and can be cancelled", async ({ page }) => {
  await page.route("**/api/media", async (route) => {
    await new Promise((r) => setTimeout(r, 4000));
    // On a slow machine the wait ends after the upload was cancelled: there is no request left to continue.
    await route.continue().catch(() => {});
  });
  await page.goto("/files");
  const big = Buffer.alloc(12 * 1024 * 1024, 1);
  await upload(page, "demo.mp4", "video/mp4", big);
  await expect(page.getByLabel("Upload progress for demo.mp4")).toBeVisible();
  await page.getByRole("button", { name: "Cancel upload: demo.mp4" }).click();
  await expect(page.getByTestId("upload-row")).toContainText("Cancelled");
  await page.unroute("**/api/media");
  await page.getByRole("button", { name: "Close" }).first().click();
  expect(await withDb((sql) => sql`select 1 from media`)).toHaveLength(0);
});

test("details list where a file is used and a delete of a visible post's cover is refused", async ({
  page,
}) => {
  await page.goto("/files");
  await upload(page, "cover.png", "image/png", PNG);
  await uploaded(page);
  const [row] = await withDb((sql) => sql`select id, file_name, mime_type from media`);
  const file = blogFileName({
    id: row!.id as string,
    fileName: row!.file_name as string,
    mimeType: row!.mime_type as string,
  });
  await withDb(
    (sql) => sql`insert into posts (app_slug, slug, title, date, cover, status)
                 values ('filesapp', 'launch-day', 'Launch day', '2027-01-01', ${`/blog/filesapp/${file}`}, 'visible')`,
  );
  await page.goto("/files");
  await expect(page.locator(`[data-testid="file-grid"]:visible`)).toContainText("Used in 1 place");
  await page.getByRole("button", { name: "Open details for cover.png" }).click();
  const used = page.getByTestId("used-in");
  await expect(used).toContainText("Launch day");
  await expect(used.getByRole("link", { name: "Launch day" })).toHaveAttribute(
    "href",
    /\/posts\/[0-9a-f-]{36}/,
  );
  await expect(page.getByText("so it cannot be deleted")).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);

  await page.getByRole("button", { name: "Delete file" }).click();
  await page
    .getByRole("group", { name: "Delete this file?" })
    .getByRole("button", { name: "Delete file" })
    .click();
  await expect(page.getByTestId("delete-refused")).toContainText('"Launch day"');
  expect(await withDb((sql) => sql`select 1 from media where deleted_at is null`)).toHaveLength(1);

  // Hidden again: now it can be deleted after confirming.
  await withDb((sql) => sql`update posts set status = 'hidden' where slug = 'launch-day'`);
  await page.getByRole("button", { name: "Delete file" }).click();
  await page
    .getByRole("group", { name: "Delete this file?" })
    .getByRole("button", { name: "Delete file" })
    .click();
  await expect(page.getByRole("heading", { name: "No files yet" })).toBeVisible();
});

test("a 3 MB photo gets an offered copy under 1 MB with both sizes shown", async ({ page }) => {
  await page.goto("/files");
  const big = await noisyImage(2400, 1600, "jpeg");
  await upload(page, "big.jpg", "image/jpeg", big);
  await uploaded(page);
  await page.getByRole("button", { name: "Open details for big.jpg" }).click();
  await expect(page.getByText("Blog images must be 1 MB or less.")).toBeVisible();
  await page.getByRole("button", { name: "Show sizes" }).click();
  const sizes = page.getByTestId("blog-sizes");
  await expect(sizes).toContainText("Before:");
  await expect(sizes).toContainText("1600 by 900");
  await page.getByRole("button", { name: "Save the smaller copy" }).click();
  await expect(page.getByText("Smaller copy saved as a new file").first()).toBeVisible();
  expect(
    await withDb(
      (sql) => sql`select 1 from media where source_media_id is not null and size_bytes <= 1048576`,
    ),
  ).toHaveLength(1);
});

test("description saves and a photo's GPS data is gone from the stored file", async ({ page }) => {
  await page.goto("/files");
  await upload(page, "gps.jpg", "image/jpeg", await jpegWithGps(120, 80));
  await uploaded(page);
  await page.getByRole("button", { name: "Open details for gps.jpg" }).click();
  await page.getByLabel("Description").fill("A red test card");
  await page.getByRole("button", { name: "Save description" }).click();
  await expect(page.getByText("Description saved").first()).toBeVisible();
  expect(await withDb((sql) => sql`select 1 from media where description = 'A red test card'`)).toHaveLength(
    1,
  );
  // The signed link serves the stored file: no GPS in it.
  const res = await page.request.get(
    "/api/media/" + (await withDb((sql) => sql`select id from media`))[0]!.id + "/file",
  );
  const body = await res.body();
  expect(res.ok()).toBe(true);
  expect(body.includes(Buffer.from("GPS"))).toBe(false);
  expect(body.includes(Buffer.from("TestPhone"))).toBe(false);
});

test("search and filters narrow the list and say when nothing matches", async ({ page }) => {
  await page.goto("/files");
  await upload(page, "alpha.png", "image/png", PNG);
  await uploaded(page);
  await page.getByLabel("Search files").fill("zzz");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("heading", { name: "No files match" })).toBeVisible();
  await page.getByRole("link", { name: "Clear filters" }).first().click();
  await expect(page.locator(`[data-testid="file-grid"]:visible`)).toContainText("alpha.png");
  await page.getByLabel("Type").selectOption("video");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("heading", { name: "No files match" })).toBeVisible();
});

test("keyboard: a file opens with Enter and closes with Escape", async ({ page }) => {
  await page.goto("/files");
  await upload(page, "kb.png", "image/png", PNG);
  await uploaded(page);
  const open = page.getByRole("button", { name: "Open details for kb.png" });
  // The list is refreshed after an upload and the button only works once the page has hydrated: repeat the
  // keyboard step until the details open (the page is polling, so "network idle" never comes).
  await expect(async () => {
    await open.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "kb.png" })).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "kb.png" })).toHaveCount(0);
});
