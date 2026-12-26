import { expect, test, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";

/** Covers made with AI, against the same mock as ai-writing.spec.ts. */
const MOCK = process.env.E2E_AI_MOCK_URL;
test.skip(!MOCK, "needs E2E_AI_MOCK_URL (the web server must use <mock>/openai/v1 as OPENAI_API_URL)");

let postId = "";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from ai_keys`;
    await sql`delete from settings where key like 'ai.image_model.%'`;
    await sql`delete from posts where app_slug = 'coverapp'`;
    await sql`delete from media where file_name = 'autumn-sale-cover.jpg'`;
    await sql`delete from apps where slug = 'coverapp'`;
  });
}

test.beforeEach(async () => {
  await fetch(`${MOCK}/control/reset`, { method: "POST" });
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled) values ('coverapp', 'Cover App', true)`;
    const [row] =
      await sql`insert into posts (app_slug, slug, title, description, date, body, status, author_name)
      values ('coverapp', 'autumn-sale', 'Autumn sale', 'What is new.', '2027-01-05', 'Text', 'hidden', 'Ana')
      returning id`;
    postId = row!.id as string;
  });
});
test.afterAll(clean);

async function connectKey(page: Page) {
  await page.goto("/settings");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Provider", { exact: true }).selectOption("openai");
  await page.getByLabel("OpenAI API key").fill("sk-mock-e2e");
  await page.getByRole("button", { name: "Check and connect key" }).click();
  await expect(page.locator("#ai").getByText("Connected", { exact: true })).toBeVisible();
}
const pickModel = () =>
  withDb(
    (sql) =>
      sql`insert into settings (key, value) values ('ai.image_model.openai', '"mock-image-model"'::jsonb)`,
  );
const files = () =>
  withDb(
    (sql) =>
      sql`select width, height, mime_type, description from media where file_name = 'autumn-sale-cover.jpg'`,
  );
const noSideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("an Owner picks the picture model, a cover is made, looked at, and only then kept", async ({ page }) => {
  await page.goto(`/posts/${postId}`);
  await page.getByRole("button", { name: "Make with AI" }).click();
  await expect(page.getByRole("dialog")).toContainText("Connect your own key for one of them");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Make with AI" })).toBeFocused();

  await connectKey(page);
  await page.getByLabel("Picture model", { exact: true }).fill("mock-image-model");
  await page.getByRole("button", { name: "Save picture model" }).click();
  await expect(page.getByText("Picture model saved.", { exact: true })).toBeVisible();

  await page.goto(`/posts/${postId}`);
  await page.getByRole("button", { name: "Make with AI" }).click();
  await page.getByLabel("What the picture should show").fill("A quiet hill");
  await expect(page.getByTestId("cover-sent")).toContainText("Title of the post: Autumn sale");
  await expect(page.getByTestId("cover-sent")).toContainText("The person's instruction: A quiet hill");
  await page.getByRole("button", { name: "Make picture" }).click();
  const made = page.getByTestId("cover-made");
  await expect(made).toBeVisible();
  await expect.poll(() => made.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1600);
  expect(await files()).toHaveLength(0);

  await page.getByRole("dialog").getByLabel("What the cover shows").fill("A hill under a pale sky");
  await page.getByRole("button", { name: "Use as cover" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("cover-address")).toHaveText(
    /\/blog\/coverapp\/autumn-sale-cover-[0-9a-f]{8}\.jpg/,
  );
  await expect(page.getByTestId("cover-picture")).toHaveAttribute("alt", "A hill under a pale sky");
  await expect(page.locator('[data-testid="autosave-status"]:visible')).toContainText("Draft saved", {
    timeout: 10_000,
  });
  expect(await files()).toEqual([
    { width: 1600, height: 900, mime_type: "image/jpeg", description: "A hill under a pale sky" },
  ]);
});

test("each step fits the screen and passes the accessibility check in both themes", async ({ page }) => {
  await connectKey(page);
  await pickModel();
  for (const theme of THEMES) {
    await openInTheme(page, `/posts/${postId}`, theme);
    await page.getByRole("button", { name: "Make with AI" }).click();
    await expect(page.getByTestId("cover-sent")).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    expect(await noSideways(page)).toBe(true);
    await page.getByRole("button", { name: "Make picture" }).click();
    await expect(page.getByTestId("cover-made")).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    expect(await noSideways(page)).toBe(true);
    await page.keyboard.press("Escape");

    await openInTheme(page, "/settings", theme);
    const card = page.getByRole("region", { name: "Picture model for covers" });
    await expect(card.getByText("Loading the list of models")).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
  }
});
