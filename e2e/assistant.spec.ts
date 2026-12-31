import { expect, test, type Locator, type Page } from "@playwright/test";
import { openInTheme, seriousViolations, THEMES } from "./axe";
import { withDb } from "./db";
import { cleanDocs } from "./docs";
import { openTable, seedTable } from "./tables";

/** The assistant against the same mock as ai-writing.spec.ts. What the mock model does is written in the message. */
const MOCK = process.env.E2E_AI_MOCK_URL;
test.skip(!MOCK, "needs E2E_AI_MOCK_URL (the web server must use <mock>/openai/v1 as OPENAI_API_URL)");

let postId = "";

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from assistant_chats`;
    await sql`delete from ai_keys`;
    await sql`delete from rate_limit_counters where bucket = 'ai-suggest'`;
    await sql`delete from posts where app_slug = 'e2e-assist'`;
    await sql`delete from apps where slug = 'e2e-assist'`;
  });
}

test.beforeEach(async ({ page }) => {
  await fetch(`${MOCK}/control/reset`, { method: "POST" });
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled, in_site) values ('e2e-assist', 'Assist App', true, true)`;
    const [row] =
      await sql`insert into posts (app_slug, slug, title, description, date, body, status, author_name)
      values ('e2e-assist', 'winter-offer', 'Winter offer', 'What is new.', '2027-01-05', 'Text of the post', 'hidden', 'Ana')
      returning id`;
    postId = row!.id as string;
  });
  await page.addInitScript(() => localStorage.setItem("studio-app", "e2e-assist"));
});
test.afterAll(clean);

async function connectKey(page: Page) {
  await page.goto("/settings");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Provider", { exact: true }).selectOption("openai");
  await page.getByLabel("OpenAI API key").fill("sk-mock-e2e");
  await page.getByRole("button", { name: "Check and connect key" }).click();
  await expect(page.locator("#ai").getByText("Connected", { exact: true })).toBeVisible();
  await withDb((sql) => sql`update ai_keys set model = 'mock-model'`);
}

const panel = (page: Page) => page.getByRole("complementary", { name: "Assistant" });
const closedField = (page: Page) => page.locator("[data-assistant-open]");
const isPhone = (page: Page) => page.evaluate(() => matchMedia("(max-width: 760px)").matches);
const noSideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function say(place: Locator, text: string) {
  await place.getByLabel("Message", { exact: true }).fill(text);
  await place.getByRole("button", { name: "Send", exact: true }).click();
}
const change = (fields: Record<string, unknown>) =>
  `Make it better\nuse get_post ${JSON.stringify({ id: postId })}\nthen\n` +
  `use update_post_draft ${JSON.stringify({ id: "$id", revision: "$revision", ...fields })}`;
const title = async () => {
  const [row] = await withDb((sql) => sql`select title, draft_fields from posts where id = ${postId}`);
  return ((row!.draft_fields as { title?: string } | null)?.title ?? row!.title) as string;
};

test("without a key the panel leads to Settings", async ({ page }) => {
  await page.goto("/posts");
  await closedField(page).click();
  await expect(panel(page).getByRole("heading", { name: "Connect an AI provider first" })).toBeVisible();
  await expect(panel(page).getByRole("link", { name: "Open Settings" })).toHaveAttribute(
    "href",
    "/settings#ai",
  );
});

test("a change waits for the person, is applied in the open post, and the assistant hears of it", async ({
  page,
}) => {
  await connectKey(page);
  await page.goto(`/posts/${postId}`);
  await page.waitForLoadState("networkidle");
  await closedField(page).click();
  await expect(panel(page).getByRole("button", { name: "Improve the SEO of this post" })).toBeVisible();

  await say(panel(page), change({ title: "Winter offer, now longer" }));
  const card = panel(page).getByRole("region", { name: "1 change to approve" });
  await expect(card).toContainText("Nothing is changed until you apply it.");
  await expect(card).toContainText("Winter offer, now longer");
  expect(await title()).toBe("Winter offer");
  await card.getByRole("button", { name: "Show original" }).click();
  await expect(card).toContainText("Original: Winter offer");

  await card.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(panel(page).getByText("Applied", { exact: true })).toBeVisible();
  await expect(panel(page).getByTestId("assistant-answer").last()).toContainText("The Studio said:");
  expect(await title()).toBe("Winter offer, now longer");
  await expect(page.getByLabel("Title", { exact: true }).first()).toHaveValue("Winter offer, now longer");
});

test("several changes are reviewed one after the other, and a discarded one is not made", async ({
  page,
}) => {
  await connectKey(page);
  await page.goto("/posts");
  await closedField(page).click();
  await say(
    panel(page),
    'Three ideas\nuse create_idea {"text":"First idea"}\nuse create_idea {"text":"Second idea"}\nuse create_idea {"text":"Third idea"}',
  );
  const card = panel(page).getByRole("region", { name: "3 changes to approve" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Start review" }).click();
  await expect(panel(page).getByText("Change 1 of 3")).toBeVisible();
  await panel(page).getByRole("button", { name: "Discard", exact: true }).click();
  await expect(panel(page).getByText("Change 2 of 3")).toBeVisible();
  await panel(page).getByRole("button", { name: "Apply all" }).click();
  await expect(panel(page).getByTestId("assistant-answer").last()).toContainText("The Studio said:");
  await expect(panel(page).getByText("Applied", { exact: true })).toHaveCount(2);
  await expect(panel(page).getByText("Discarded", { exact: true })).toHaveCount(1);
  const ideas = await withDb(
    (sql) =>
      sql`select text from ideas where text in ('First idea', 'Second idea', 'Third idea') order by text`,
  );
  expect(ideas.map((i) => i.text)).toEqual(["Second idea", "Third idea"]);
  await withDb((sql) => sql`delete from ideas where text in ('Second idea', 'Third idea')`);
});

/** What a model sends for a tool that has none of its own. */
const useTool = (tool: string, input: unknown) => `use use_tool ${JSON.stringify({ tool, input })}`;

test("the assistant changes a member's access and the person's own theme, once each is applied", async ({
  page,
}) => {
  const email = "assist-member@example.com";
  const forget = () =>
    withDb(async (sql) => {
      await sql`delete from members where email = ${email}`;
      await sql`update members set theme = null where email = 'owner@example.com'`;
    });
  await forget();
  const { id, editor } = await withDb(async (sql) => {
    const [row] = await sql`insert into members (email, name, role_id)
      select ${email}, 'Mia Member', id from roles where built_in_key = 'writer' returning id`;
    const [role] = await sql`select id from roles where built_in_key = 'editor'`;
    return { id: row!.id as string, editor: role!.id as string };
  });
  await connectKey(page);
  await page.goto("/team");
  await closedField(page).click();
  await say(
    panel(page),
    `Make Mia an editor\n${useTool("change_member_access", { id, roleId: editor, apps: ["e2e-assist"] })}`,
  );
  const card = panel(page).getByRole("region", { name: "1 change to approve" });
  await expect(card).toContainText("Mia Member (assist-member@example.com)");
  await expect(card).toContainText("Editor");
  await expect(card).toContainText("Assist App");
  await expect(card).toContainText("This changes who can use the Studio, or what they can do in it.");
  await card.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(panel(page).getByText("Mia Member is now Editor.").first()).toBeVisible();
  // The open page shows it without a reload.
  const row = page.getByRole("listitem").or(page.getByRole("row")).filter({ hasText: email }).first();
  if (!(await isPhone(page))) await expect(row).toContainText("Editor");

  const theme = () => page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  const other = (await theme()) === "dark" ? "light" : "dark";
  await say(panel(page), `Change my theme\n${useTool("set_my_theme", { theme: other })}`);
  await panel(page).getByRole("button", { name: "Apply", exact: true }).click();
  await expect.poll(theme).toBe(other);
  await forget();
});

test("the assistant changes the open table: the card shows each row, and the page follows", async ({
  page,
}) => {
  await cleanDocs();
  const { id, rowId } = await seedTable("Events");
  const [fair, webinar] = [await rowId("Spring fair"), await rowId("Webinar")];
  await connectKey(page);
  await openTable(page, id);
  await closedField(page).click();
  const input = {
    id,
    rows: [
      { id: fair, title: "Spring fair 2027", values: { Stage: "Done", Notes: "Hall 4" } },
      { id: webinar, values: { Stage: "To do", Cost: null } },
    ],
  };
  await say(panel(page), `Tidy up my events\nuse change_table_rows ${JSON.stringify(input)}`);
  const card = panel(page).getByRole("region", { name: "1 change to approve" });
  await expect(card).toContainText("Change rows of a table");
  await expect(card).toContainText("Name: Spring fair 2027");
  await expect(card).toContainText("Notes: Hall 4");
  await expect(card).toContainText("Cost: Empty");
  await card.getByRole("button", { name: "Show original" }).click();
  await expect(card).toContainText("Stage: In progress");
  expect(await noSideways(page)).toBe(true);
  // Nothing has happened yet, though the Studio tried it to make the card.
  const stages = () =>
    withDb(async (sql) =>
      (
        await sql`select "values" ->> 'stage00000' as stage from docs where id in (${fair}, ${webinar}) order by title`
      ).map((r) => r.stage as string),
    );
  expect(await stages()).toEqual(["doing00000", "done000000"]);
  await card.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(panel(page).getByText("2 rows changed.").first()).toBeVisible();
  expect(await stages()).toEqual(["done000000", "todo000000"]);
  await expect(page.getByRole("grid").getByText("Hall 4")).toBeAttached({ timeout: 20_000 });

  const kind = { id, column: "Stage", kind: "date" };
  const turn = (more: object) => useTool("turn_table_column", { ...kind, ...more });
  await say(panel(page), `Make the stage a date\n${turn({ loseValues: true })}`);
  const second = panel(page).getByRole("region", { name: "1 change to approve" });
  await expect(second).toContainText('"Stage" in Events');
  await expect(second).toContainText("In 3 rows");
  await second.getByRole("button", { name: "Discard", exact: true }).click();
  expect(await stages()).toEqual(["done000000", "todo000000"]);
  await cleanDocs();
});

test("a chat goes on after a reload and is found, renamed and deleted in the earlier chats", async ({
  page,
}) => {
  await connectKey(page);
  await page.goto("/posts");
  await closedField(page).click();
  await say(panel(page), "Hello there");
  await expect(panel(page).getByTestId("assistant-answer")).toContainText("Suggestion: Hello there");
  await page.reload();
  await expect(panel(page).getByTestId("assistant-answer")).toContainText("Suggestion: Hello there");

  await panel(page).getByRole("button", { name: "New chat" }).click();
  await expect(panel(page).getByRole("heading", { name: "What do you want to do?" })).toBeVisible();
  await panel(page)
    .getByRole("button", { name: /Earlier chats/ })
    .click();
  await panel(page).getByLabel("Search your chats").fill("nothing like this");
  await expect(panel(page).getByText("No chat has these words.")).toBeVisible();
  await panel(page).getByLabel("Search your chats").fill("hello");
  await panel(page).getByRole("button", { name: "Options for Hello there" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Greetings");
  await page.getByRole("dialog").getByRole("button", { name: "Save name" }).click();
  await panel(page).getByLabel("Search your chats").fill("");
  await panel(page)
    .getByRole("button", { name: /^Greetings/ })
    .click();
  await expect(panel(page).getByTestId("assistant-answer")).toContainText("Suggestion: Hello there");

  await panel(page)
    .getByRole("button", { name: /Earlier chats/ })
    .click();
  await panel(page).getByRole("button", { name: "Options for Greetings" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete chat" }).click();
  await expect(panel(page).getByText("You have no earlier chats.")).toBeVisible();
  expect(await withDb((sql) => sql`select count(*)::int as n from assistant_chats`)).toEqual([{ n: 0 }]);
});

test("Home has the field in the page, and a post is mentioned with @", async ({ page }) => {
  await connectKey(page);
  await page.goto("/");
  const home = page.getByRole("region", { name: "Ask the assistant" });
  const field = home.getByLabel("Message", { exact: true });
  await field.click();
  await field.pressSequentially("Look at @Wint");
  await page.getByRole("option", { name: /Winter offer/ }).click();
  await expect(field).toHaveValue("Look at @Winter offer ");
  await home.getByRole("button", { name: "Send", exact: true }).click();
  await expect(panel(page).getByTestId("assistant-answer")).toContainText(
    "Suggestion: Look at @Winter offer",
  );
  await expect(home).toHaveCount(0);
  await panel(page).getByRole("button", { name: "Close the assistant" }).click();
  await expect(home.getByRole("button", { name: /Back to the chat/ })).toBeVisible();
});

/** A small picture as the clipboard gives it. */
const pastePicture = (field: Locator) =>
  field.evaluate(async (el) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 40, height: 30 });
    const pen = canvas.getContext("2d")!;
    pen.fillStyle = "#336699";
    pen.fillRect(0, 0, 40, 30);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([blob!], "image.png", { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });

test("a pasted image and an uploaded text go to the assistant, and the answer is copied with an icon", async ({
  page,
  context,
}) => {
  await connectKey(page);
  await page.goto("/posts");
  await closedField(page).click();
  await pastePicture(panel(page).getByLabel("Message", { exact: true }));
  const attached = panel(page).getByRole("list", { name: "Attached files" });
  const picture = attached.getByRole("link");
  await expect(picture).toBeVisible();
  await expect
    .poll(() => picture.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth))
    .not.toBe(0);
  const id = /[0-9a-f-]{36}/.exec((await picture.getAttribute("href"))!)![0];

  await panel(page).getByRole("button", { name: "Add to the message" }).click();
  const choosing = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Upload files" }).click();
  await (
    await choosing
  ).setFiles({ name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("The van is new.") });
  await expect(attached.getByText("notes.md")).toBeVisible();
  expect(await noSideways(page)).toBe(true);
  await say(panel(page), "What do you see?");
  await expect(panel(page).getByTestId("assistant-answer")).toContainText("Suggestion: What do you see?");
  await expect(attached.getByRole("link")).toBeVisible();
  await expect(panel(page).getByRole("button", { name: /^Remove / })).toHaveCount(0);

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await panel(page).getByRole("button", { name: "Copy answer" }).click();
  await expect(panel(page).getByText("Copied", { exact: true })).toBeAttached();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("What do you see?");
  await withDb((sql) => sql`delete from media where id = ${id}`);
});

test("on a computer a message can be sent from the foot of the page", async ({ page }) => {
  await connectKey(page);
  await page.goto("/posts");
  test.skip(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "a button on touch screens");
  await say(page.locator("[data-assistant-field]"), "Hello from below");
  await expect(panel(page).getByTestId("assistant-answer")).toContainText("Suggestion: Hello from below");
});

test("the panel stands beside the page, expands over it, and Escape goes back", async ({ page }) => {
  await connectKey(page);
  await page.goto("/posts");
  await closedField(page).click();
  const column = page.locator("div:has(> #main)");
  if (await isPhone(page)) {
    await expect(column).toHaveAttribute("inert", "");
    const box = (await panel(page).boundingBox())!;
    expect(box.width).toBe(page.viewportSize()!.width);
    await expect(panel(page).getByRole("button", { name: "Expand" })).toHaveCount(0);
  } else {
    await expect(panel(page).getByLabel("Message", { exact: true })).toBeFocused();
    await expect(column).not.toHaveAttribute("inert", "");
    await panel(page).getByRole("button", { name: "Expand" }).click();
    await expect(column).toHaveAttribute("inert", "");
    await panel(page).getByLabel("Message", { exact: true }).press("Escape");
    await expect(panel(page).getByRole("button", { name: "Expand" })).toBeVisible();
    await expect(column).not.toHaveAttribute("inert", "");
  }
  expect(await noSideways(page)).toBe(true);
  await panel(page).getByLabel("Message", { exact: true }).press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(closedField(page)).toBeFocused();
});

/** How far the document goes on under the Studio: an empty page to scroll into. */
const emptyBelow = (page: Page) =>
  page.evaluate(() => {
    const shell = document.getElementById("main")!.parentElement!.parentElement!;
    return document.documentElement.scrollHeight - Math.ceil(shell.getBoundingClientRect().height);
  });

test("a long chat scrolls in the panel and does not make the page longer", async ({ page }) => {
  await connectKey(page);
  await page.goto("/plan");
  await closedField(page).click();
  await say(panel(page), Array.from({ length: 150 }, (_, i) => `Line ${i + 1}`).join("\n"));
  await expect(panel(page).getByTestId("assistant-answer")).toContainText("Suggestion: Line 1");
  const thread = panel(page).getByRole("region", { name: "Chat", exact: true });
  expect(await thread.evaluate((el) => el.scrollHeight > 2 * window.innerHeight)).toBe(true);
  await expect.poll(() => emptyBelow(page)).toBeLessThanOrEqual(0);
});

test("the narrow sidebar in a low window does not make the page longer", async ({ page }) => {
  test.skip(await isPhone(page), "a phone has no sidebar");
  await page.addInitScript(() => localStorage.setItem("studio-sidebar-collapsed", "1"));
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.goto("/files");
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  await expect.poll(() => emptyBelow(page)).toBeLessThanOrEqual(0);
});

for (const theme of THEMES)
  test(`no serious accessibility problem (${theme})`, async ({ page }) => {
    await connectKey(page);
    await openInTheme(page, "/", theme);
    await expect(page.getByRole("region", { name: "Ask the assistant" })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await openInTheme(page, `/posts/${postId}`, theme);
    await page.waitForLoadState("networkidle");
    expect(await seriousViolations(page)).toEqual([]);
    await closedField(page).click();
    await say(panel(page), change({ title: "Winter offer, now longer" }));
    await expect(panel(page).getByRole("region", { name: "1 change to approve" })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    await panel(page)
      .getByRole("button", { name: /Earlier chats/ })
      .click();
    await expect(panel(page).getByRole("button", { name: /^Options for/ })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });

test("on a touch screen the field makes room while somebody types and does not take the next tap", async ({
  page,
}) => {
  test.skip(!(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)), "touch screens only");
  await page.goto(`/posts/${postId}`);
  await page.waitForLoadState("networkidle");
  const inView = async () => {
    const box = await closedField(page).boundingBox();
    return box !== null && box.y + box.height <= page.viewportSize()!.height;
  };
  expect(await inView()).toBe(true);
  await page.getByLabel("Title", { exact: true }).first().click();
  await expect.poll(inView).toBe(false);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByRole("button", { name: "Preview", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect.poll(inView).toBe(true);
});
