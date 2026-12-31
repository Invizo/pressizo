import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";

/** Runs against the second web app: posts are kept in the Studio, and a website reads them with a key. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const PAGE = "/developers/api";
const clean = () =>
  withDb(async (sql) => {
    await sql`delete from website_keys`;
    await sql`delete from post_versions`;
    await sql`delete from post_revisions`;
    await sql`delete from posts`;
    await sql`delete from media where file_name = 'boat.png'`;
    await sql`delete from apps where slug in ('paper-boat', 'empty-shelf')`;
    await sql`delete from repo_connection`;
    await sql`delete from settings where key in ('posts.storage', 'website.paused')`;
  });
test.beforeEach(async () => {
  await clean();
  await withDb(async (sql) => {
    await sql`insert into settings (key, value) values ('posts.storage', '"studio"')`;
    await sql`insert into apps (slug, name, blog_enabled)
      values ('paper-boat', 'Paper Boat', true), ('empty-shelf', 'Empty Shelf', true)`;
  });
});
test.afterAll(clean);

const shot = (page: Page, name: string) =>
  page.screenshot({
    path: `test-results/website-api-${name}-${page.viewportSize()!.width}.png`,
    fullPage: true,
  });
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const addPost = () =>
  withDb(
    (sql) => sql`insert into posts (app_slug, slug, title, description, date, body, category) values
      ('paper-boat', 'first-post', 'First post', 'A short one.', '2027-01-10', 'Hello **reader**.', 'Guides')
      returning id`,
  ).then(([row]) => row!.id as string);
async function makeKey(page: Page, name: string): Promise<string> {
  await page.goto(PAGE);
  await page.getByRole("button", { name: "Create a key" }).click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("dialog").getByRole("combobox", { name: "App" }).click();
  await page.getByRole("option", { name: "Paper Boat" }).click();
  await page.getByRole("button", { name: "Create key" }).click();
  const key = await page.getByRole("textbox", { name: "Key", exact: true }).inputValue();
  expect(key).toMatch(/^ivz_web_/);
  return key;
}
/** What a website does: a request with the key and without the Studio's cookie. */
const reader = (request: APIRequestContext, key: string) => (path: string) =>
  request.get(`/api/content/v1/paper-boat${path}`, {
    headers: { authorization: `Bearer ${key}` },
    failOnStatusCode: false,
  });

test("a website reads a visible post with its picture until the post is hidden or the key is ended", async ({
  page,
  playwright,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const id = await addPost();
  await page.goto("/integrations");
  await page.getByRole("link", { name: "Connect the website of Paper Boat" }).click();
  await page.waitForURL(`**${PAGE}`);
  const key = await makeKey(page, "Paper Boat website");
  await shot(page, "shown-once");
  await page.getByRole("button", { name: "I have copied it" }).click();
  await expect(page.getByRole("heading", { name: "1 website has a key" })).toBeVisible();
  await page.reload();
  expect(await page.content()).not.toContain(key);

  const website = await playwright.request.newContext({
    baseURL: baseURL!,
    storageState: { cookies: [], origins: [] },
  });
  const ask = reader(website, key);
  expect(await (await ask("/posts")).json()).toEqual({ posts: [], nextCursor: null });
  expect((await ask("/posts/first-post")).status()).toBe(404);
  // A category that only a draft has is not told.
  expect(await (await ask("/categories")).json()).toEqual({ categories: [] });

  await page.goto(`/posts/${id}`);
  await page.getByRole("button", { name: "Choose cover" }).click();
  await page
    .locator("#post-image-upload")
    .setInputFiles({ name: "boat.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("button", { name: /boat\.png/ })).toBeVisible();
  await page.locator("#post-image-alt").fill("A paper boat");
  await page.getByRole("button", { name: "Use as cover" }).click();
  await page.getByRole("button", { name: "Save post" }).click();
  await expect(page.getByText(/^Saved \d/).first()).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.locator("#main")).toContainText("A website that has a key for this app can show it.");

  const { posts } = (await (await ask("/posts")).json()) as {
    posts: { title: string; cover: { url: string; alt: string } }[];
  };
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({
    title: "First post",
    category: "Guides",
    cover: { alt: "A paper boat" },
  });
  expect(await (await ask("/categories")).json()).toEqual({ categories: [{ name: "Guides", posts: 1 }] });
  expect(await (await ask("/posts?category=Guides")).json()).toMatchObject({
    posts: [{ slug: "first-post" }],
  });
  expect(await (await ask("/posts?category=News")).json()).toEqual({ posts: [], nextCursor: null });
  const one = await ask("/posts/first-post");
  expect((await one.json()) as object).toMatchObject({
    post: { html: expect.stringContaining("<p>Hello <strong>reader</strong>.</p>") },
  });
  const picture = await website.get(posts[0]!.cover.url);
  expect(picture.status()).toBe(200);
  expect(picture.headers()["content-type"]).toBe("image/png");
  // The Studio's own cookie opens nothing here.
  expect((await page.request.get("/api/content/v1/paper-boat/posts")).status()).toBe(401);

  await page.getByRole("button", { name: "Switch to draft" }).click();
  await expect.poll(async () => (await ask("/posts/first-post")).status()).toBe(404);
  expect((await website.get(posts[0]!.cover.url)).status()).toBe(404);

  await page.goto(PAGE);
  await page.getByRole("button", { name: "Pause all websites" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Pause all websites" }).click();
  await expect(page.getByRole("heading", { name: "Website access is paused" })).toBeVisible();
  expect((await ask("/posts")).status()).toBe(503);
  await shot(page, "paused");
  await page.getByRole("button", { name: "Resume website access" }).click();
  await expect(page.getByRole("heading", { name: "1 website has a key" })).toBeVisible();
  expect((await ask("/posts")).status()).toBe(200);

  await page.getByRole("button", { name: "End key of Paper Boat website" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "End key" }).click();
  await expect(page.getByRole("heading", { name: "Give your website a key" })).toBeVisible();
  expect((await ask("/posts")).status()).toBe(401);
  await website.dispose();
});

test("API and MCP show the website that is chosen in the sidebar, and only that one", async ({ page }) => {
  await makeKey(page, "Paper Boat website");
  await page.getByRole("button", { name: "I have copied it" }).click();
  const main = page.getByRole("main");
  /** The switcher stands in the sidebar, on a phone in the menu. */
  const pick = async (name: string) => {
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    const phone = await menu.isVisible();
    if (phone) await menu.click();
    await page.getByRole("button", { name: /^App: / }).click();
    await page.getByRole("menuitemradio", { name, exact: true }).click();
    await expect(page.getByRole("button", { name: `App: ${name}` })).toBeVisible();
    if (phone)
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /^Close/ })
        .click();
  };
  const look = async (name: string) => {
    for (const theme of THEMES) {
      await openInTheme(page, new URL(page.url()).pathname, theme);
      expect(await seriousViolations(page), name).toEqual([]);
      expect(await fits(page), name).toBe(true);
      await shot(page, `${name}-${theme}`);
    }
  };

  await pick("Empty Shelf");
  await expect(main).toContainText("Only Empty Shelf is shown. 1 key of another app is not shown.");
  await expect(main.getByRole("heading", { name: "Give your website a key" })).toBeVisible();
  await expect(main).not.toContainText("Paper Boat");
  await expect(main).toContainText("/api/content/v1/empty-shelf/posts");
  await expect(main.getByRole("combobox", { name: "App" })).toHaveCount(0);
  await look("chosen-empty");
  await page.getByRole("button", { name: "Create a key" }).click();
  await expect(page.getByRole("dialog").getByRole("combobox", { name: "App" })).toContainText("Empty Shelf");
  await page.getByLabel("Name", { exact: true }).fill("Shelf website");
  await page.getByRole("button", { name: "Create key" }).click();
  await page.getByRole("button", { name: "I have copied it" }).click();
  await expect(main.getByRole("list", { name: "Keys of websites" }).getByRole("listitem")).toHaveCount(1);
  await expect(main).toContainText("Empty Shelf, key ends in");
  await expect(main.getByRole("button", { name: "Pause all websites" })).toBeVisible();
  await look("chosen");

  // The other tab and MCP follow too, and the reminder on Home opens the website it is about.
  await page.getByRole("link", { name: "Scripts", exact: true }).click();
  await expect(main).toContainText("Only access tokens that reach Empty Shelf are shown.");
  await look("chosen-scripts");
  await page.goto("/developers/mcp");
  await expect(main).toContainText("Only connections that reach Empty Shelf are shown.");
  await look("chosen-mcp");
  // So does Integrations: its card alone, with the way to its keys.
  await page.goto("/integrations");
  await expect(page.getByTestId("app-list").getByRole("listitem")).toHaveCount(1);
  await expect(main.getByRole("link", { name: "Manage the website access of Empty Shelf" })).toBeVisible();
  await look("chosen-integrations");
  await withDb(
    (sql) => sql`insert into website_key_counts (key_id, at, answered, refused)
      select id, now() - interval '5 minutes', 10, 1840 from website_keys where name = 'Paper Boat website'`,
  );
  await page.goto("/");
  await page
    .getByRole("link", { name: /Paper Boat website/ })
    .first()
    .click();
  await page.waitForURL(`**${PAGE}?app=paper-boat`);
  await expect(main).toContainText("The key of Paper Boat website is over its limit.");
  await expect(main).not.toContainText("Shelf website");

  await main.getByRole("link", { name: "Show all apps" }).click();
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  await expect(main.getByRole("list", { name: "Keys of websites" }).getByRole("listitem")).toHaveCount(2);
  await expect(main.getByRole("link", { name: "Show all apps" })).toHaveCount(0);
});

test("without a site the pages lead to adding one, and then to the key", async ({ page }) => {
  const others = await withDb(async (sql) => {
    await sql`delete from apps where slug in ('paper-boat', 'empty-shelf')`;
    return sql`update apps set blog_enabled = false where blog_enabled returning slug`;
  });
  try {
    await page.goto(PAGE);
    await expect(page.getByRole("heading", { name: "Add your site first" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Create a key" })).toHaveCount(0);
    await shot(page, "site-first");
    await page.getByRole("link", { name: "Open Integrations" }).last().click();
    await page.waitForURL("**/integrations#apps-heading");
    await expect(page.getByRole("link", { name: /^Connect the website/ })).toHaveCount(0);
    const headerEnds = (await page.locator("header").first().boundingBox())!;
    const list = (await page.getByRole("heading", { name: "Your sites and products" }).boundingBox())!;
    expect(list.y).toBeGreaterThanOrEqual(headerEnds.y + headerEnds.height);
    // Scrolled, the time zone bar lies half under the header, and axe measures the half that is left.
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await seriousViolations(page)).toEqual([]);
    expect(await fits(page)).toBe(true);
    await shot(page, "integrations-site-first");
    await page.getByLabel("Name of the site or product").fill("Paper Boat");
    await page.getByRole("button", { name: "Add site or product" }).click();
    await page.getByRole("link", { name: "Connect the website of Paper Boat" }).click();
    await expect(page.getByRole("button", { name: "Create a key" })).toBeVisible();
  } finally {
    for (const { slug } of others)
      await withDb((sql) => sql`update apps set blog_enabled = true where slug = ${slug}`);
  }
});

test("an app that holds nothing can be removed, one with a post says what it holds", async ({ page }) => {
  await addPost();
  await page.goto("/integrations");
  await page.getByRole("button", { name: "Remove Paper Boat" }).click();
  await expect(page.getByRole("dialog")).toContainText("Paper Boat cannot be removed yet");
  await expect(page.getByRole("dialog").getByRole("listitem")).toHaveText(["Blog posts1"]);
  await shot(page, "kept");
  await page.getByRole("button", { name: "Keep Paper Boat" }).click();

  await page.getByRole("button", { name: "Remove Empty Shelf" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove Empty Shelf" }).click();
  await expect(page.getByTestId("app-list")).not.toContainText("Empty Shelf");
  await page.getByLabel("Name of the site or product").fill("Empty Shelf");
  await page.getByRole("button", { name: "Add site or product" }).click();
  await expect(page.getByTestId("app-list")).toContainText("Empty Shelf");
});

for (const theme of THEMES)
  test(`every state of the page is accessible and fits the screen (${theme})`, async ({ page }) => {
    await openInTheme(page, PAGE, theme);
    const check = async (name: string) => {
      expect(await seriousViolations(page), name).toEqual([]);
      expect(await fits(page), name).toBe(true);
      await shot(page, `${name}-${theme}`);
    };
    await check("empty");
    await page.getByRole("button", { name: "Create a key" }).click();
    await check("create");
    await page.keyboard.press("Escape");
    await makeKey(page, "Paper Boat website");
    await page.getByRole("button", { name: "I have copied it" }).click();
    await withDb(
      (sql) => sql`insert into website_key_counts (key_id, at, answered, refused)
        select id, now() - interval '5 minutes', 6210, 1840 from website_keys`,
    );
    await page.reload();
    await expect(page.getByRole("heading", { name: "More requests than allowed" })).toBeVisible();
    await check("busy");
    // The examples: one language for every request, an error's own answer, and links that lead somewhere.
    const panel = (name: string) => page.getByRole("group", { name, exact: true });
    await panel("Request: All posts").getByRole("tab", { name: "curl" }).click();
    await expect(panel("Request: One post").getByRole("tabpanel")).toContainText("curl");
    await panel("Answer: One post").getByRole("tab", { name: "404" }).click();
    await expect(panel("Answer: One post").getByRole("tabpanel")).toContainText("not_found");
    await page.getByRole("main").getByRole("link", { name: "Categories", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeInViewport();
    await expect(panel("Request: Categories").getByRole("tabpanel")).toContainText("category=Guides");
    await page.screenshot({
      path: `test-results/website-api-categories-${theme}-${page.viewportSize()!.width}.png`,
    });
    await page.getByRole("link", { name: "Errors", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Errors", exact: true })).toBeInViewport();
    await page.setViewportSize({ width: 390, height: 844 });
    await check("busy");
    await page.setViewportSize({ width: 1280, height: 900 });
    await openInTheme(page, "/integrations", theme);
    await check("integrations");
    await openInTheme(page, "/", theme);
    await expect(page.getByText("Too many requests").first()).toBeVisible();
    await check("home");
  });

test("a published post says when it was updated, but not for a minor edit", async ({
  page,
  playwright,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const id = await addPost();
  await withDb((sql) => sql`update posts set status = 'visible', date = '2026-01-10' where id = ${id}`);
  const key = await makeKey(page, "Paper Boat website");
  const website = await playwright.request.newContext({
    baseURL: baseURL!,
    storageState: { cookies: [], origins: [] },
  });
  // The first save takes the link from the title; from then on a published post keeps it.
  const post = async () =>
    ((await (await reader(website, key)("/posts/first-posts")).json()) as { post: Record<string, unknown> })
      .post;
  const change = async (title: string, minor: boolean) => {
    await page.goto(`/posts/${id}`);
    await page.waitForLoadState("networkidle");
    await page.locator("#post-title:visible").fill(title);
    const option = page.getByRole("checkbox", { name: "Minor edit, don't change the date" });
    if (minor) await option.check();
    await shot(page, `minor-edit-${minor}`);
    expect(await seriousViolations(page)).toEqual([]);
    expect(await fits(page)).toBe(true);
    // "Saved" also stands there after an autosave, so the answer to the button is waited for.
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/posts/${id}/save`));
    await page.getByRole("button", { name: "Save post" }).click();
    expect((await saved).ok()).toBe(true);
    await expect(option).not.toBeChecked();
  };

  await change("First posts", true);
  expect(await post()).toMatchObject({ title: "First posts", date: "2026-01-10", updatedOn: null });
  await change("First post, now longer", false);
  const now = await post();
  expect(now).toMatchObject({ title: "First post, now longer", date: "2026-01-10" });
  expect(now.updatedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await website.dispose();
});

test("a website gets the table of contents and the schema markup a writer chose", async ({
  page,
  playwright,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const id = await addPost();
  const body = "Intro\n\n## Step 1: Your budget\n\nText.\n\n## Step 2: The offer\n\nText.";
  await withDb((sql) => sql`update posts set status = 'visible', body = ${body} where id = ${id}`);
  const key = await makeKey(page, "Paper Boat website");
  const website = await playwright.request.newContext({
    baseURL: baseURL!,
    storageState: { cookies: [], origins: [] },
  });
  const faq = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: [] };

  await page.goto(`/posts/${id}`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("checkbox", { name: "Table of contents" }).check();
  await page.getByRole("tab", { name: "Advanced" }).click();
  const schema = page.getByLabel("Schema markup");
  await schema.fill('{"@type": ');
  await page.getByRole("button", { name: "Save post" }).click();
  await expect(schema).toBeFocused();
  await expect(page.locator("#post-schema-error")).toContainText("not valid JSON");
  await shot(page, "schema-markup");
  expect(await seriousViolations(page)).toEqual([]);
  expect(await fits(page)).toBe(true);

  await schema.fill(`<script type="application/ld+json">${JSON.stringify(faq)}</script>`);
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/posts/${id}/save`));
  await page.getByRole("button", { name: "Save post" }).click();
  expect((await saved).ok()).toBe(true);

  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const contents = page.getByTestId("preview").getByRole("navigation", { name: "Table of contents" });
  await contents.getByRole("link", { name: "Step 2: The offer" }).click();
  await expect(page).toHaveURL(/#step-2-the-offer$/);
  await shot(page, "table-of-contents");

  const { posts } = (await (await reader(website, key)("/posts")).json()) as { posts: { slug: string }[] };
  const answer = await reader(website, key)(`/posts/${posts[0]!.slug}`);
  const { post } = (await answer.json()) as { post: { html: string; schema: unknown } };
  expect(post.schema).toEqual([faq]);
  expect(post.html).toContain('<a href="#step-2-the-offer">Step 2: The offer</a>');
  expect(post.html).toContain('<h2 id="step-2-the-offer">');
  await website.dispose();
});
