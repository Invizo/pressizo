import { expect, test, type Page } from "@playwright/test";
import { openTab } from "./composer";
import { withDb } from "./db";
import { THEMES, openInTheme, seriousViolations } from "./axe";

/**
 * AI writing help against the OpenAI-compatible mock (E2E_AI_MOCK_URL), which the web server under test must
 * use as OPENAI_API_URL (<mock>/openai/v1). Without it the spec is skipped, as for the GitHub mock.
 */
const MOCK = process.env.E2E_AI_MOCK_URL;
test.skip(!MOCK, "needs E2E_AI_MOCK_URL (the web server must use <mock>/openai/v1 as OPENAI_API_URL)");

type Said = { role: string; content: string };
type Logged = { path: string; body?: { input?: string | Said[]; instructions?: string; model?: string } };
const responseCalls = async (): Promise<Logged[]> => {
  const res = await fetch(`${MOCK}/control/requests?service=openai`);
  const all = (await res.json()) as { requests?: Logged[] } | Logged[];
  return (Array.isArray(all) ? all : (all.requests ?? [])).filter((r) => r.path === "/v1/responses");
};

/** The writing help's button. The assistant's field at the foot of the page has one with an icon. */
const sendButton = (page: Page) =>
  page.getByRole("button", { name: "Send", exact: true }).filter({ hasText: "Send" });

/**
 * Sends the message the way a person at this width does: Enter, or Send on a touch screen, where Enter starts a new
 * line. Enter does nothing while an answer is still being written, so it waits for Send to be back first.
 */
async function sendMessage(page: Page) {
  const send = sendButton(page);
  await expect(send).toBeEnabled();
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) await send.click();
  else await page.keyboard.press("Enter");
}

async function clean() {
  await withDb(async (sql) => {
    await sql`delete from ai_keys`;
    await sql`delete from ai_connections`;
    await sql`delete from social_posts`;
    await sql`delete from social_account_apps`;
    await sql`delete from social_accounts where external_id like 'e2e-%'`;
    await sql`delete from apps where slug like 'e2e-%'`;
  });
}

test.beforeEach(async () => {
  await fetch(`${MOCK}/control/reset`, { method: "POST" });
  await clean();
  await withDb(async (sql) => {
    await sql`insert into apps (slug, name, blog_enabled, social_enabled, in_site) values ('e2e-gridora', 'Gridora', false, true, true)`;
    const [row] = await sql`
      insert into social_accounts (network, target_kind, external_id, name, handle, status)
      values ('x', 'profile', 'e2e-x', 'Gridora on X', '@gridora_e2e', 'connected') returning id`;
    await sql`insert into social_account_apps (account_id, app_slug) values (${row!.id}, 'e2e-gridora')`;
  });
});
test.afterAll(clean);

async function saveKey(page: Page, key = "sk-mock-e2e") {
  await page.goto("/settings");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Provider", { exact: true }).selectOption("openai");
  await page.getByLabel("OpenAI API key").fill(key);
  await page.getByRole("button", { name: "Check and connect key" }).click();
}

/** A key with a model already chosen, for the tests that are not about choosing one. */
async function connectKey(page: Page, key?: string) {
  await saveKey(page, key);
  await expect(page.locator("#ai").getByText("Connected", { exact: true })).toBeVisible();
  await withDb((sql) => sql`update ai_keys set model = 'mock-model'`);
}

async function openComposer(page: Page) {
  await page.goto("/compose");
  await page.waitForLoadState("networkidle");
  await page.getByRole("checkbox", { name: /Gridora on X/ }).check();
  const help = page.getByRole("button", { name: "Writing help", exact: true }).first();
  if (await help.isVisible()) await help.click();
}

const TEXT = "First line stays. Second line changes. Third line stays.";
const MIDDLE = "Second line changes.";

async function select(page: Page, part: string) {
  await page.getByLabel("Post text").evaluate((el, p) => {
    const area = el as HTMLTextAreaElement;
    const at = area.value.indexOf(p);
    area.focus();
    area.setSelectionRange(at, at + p.length);
  }, part);
}

const press = (page: Page, name: string, field = "ai-main") =>
  page.getByTestId(field).getByRole("button", { name, exact: true }).click();
const chat = (page: Page, name = "Rewrite") => page.getByRole("region", { name, exact: true });

test("connect: a rejected key stores nothing, a good key says Connected and is shown masked", async ({
  page,
}) => {
  await saveKey(page, "sk-not-accepted-e2e");
  await expect(page.getByRole("alert").filter({ hasText: "The key was not accepted." })).toBeVisible();
  expect(await withDb((sql) => sql`select count(*)::int as n from ai_keys`)).toEqual([{ n: 0 }]);

  const key = "sk-mock-e2e-key-that-is-long-wxyz";
  const field = page.getByLabel("OpenAI API key");
  await field.fill(key);
  await page.getByRole("button", { name: "Check and connect key" }).click();
  await expect(page.locator("#ai").getByText("Connected", { exact: true })).toBeVisible();
  await expect(field).toHaveValue("");
  await expect(field).toHaveAttribute("placeholder", "••••••••••••wxyz");
  await page.reload();
  await expect(field).toHaveAttribute("placeholder", "••••••••••••wxyz");
  expect(await page.content()).not.toContain(key.slice(0, -4));
  const [row] = await withDb((sql) => sql`select credential_enc from ai_keys`);
  expect(row!.credential_enc).not.toContain(key);

  await page.getByRole("button", { name: "Remove my key" }).click();
  await expect(page.locator("#ai").getByText("Not connected", { exact: true })).toBeVisible();
  await expect(field).not.toHaveAttribute("placeholder");
  expect(await withDb((sql) => sql`select count(*)::int as n from ai_keys`)).toEqual([{ n: 0 }]);
});

test("the model is chosen in the chat, for every field and every later page", async ({ page }) => {
  await saveKey(page);
  await expect(page.locator("#ai").getByText("You have not chosen a model yet.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "AI writing model" })).toHaveCount(0);
  await openComposer(page);
  await page.getByLabel("Post text").fill(TEXT);
  await press(page, "Rewrite");
  const send = sendButton(page);
  await expect(send).toBeDisabled();

  await page.getByRole("button", { name: "Choose a model" }).click();
  await expect(page.getByRole("option")).toHaveText(["mock-image-model", "mock-model", "mock-model-large"]);
  await page.getByPlaceholder("Search or type a model id").fill("large");
  await expect(page.getByRole("option")).toHaveText(["mock-model-large"]);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Model: mock-model-large" })).toBeVisible();
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByTestId("ai-answer")).toHaveText(`Suggestion: ${TEXT}`);
  expect((await responseCalls())[0]!.body!.model).toBe("mock-model-large");

  await openComposer(page);
  await press(page, "Draft");
  await expect(page.getByRole("button", { name: "Model: mock-model-large" })).toBeVisible();
  await page.goto("/settings");
  await expect(page.locator("#ai").getByText("Your model is mock-model-large.")).toBeVisible();
});

test("a second provider: its models are in the same menu, and the chat names it before sending", async ({
  page,
}) => {
  await connectKey(page);
  await page.getByLabel("Provider", { exact: true }).selectOption("anthropic");
  await page.getByLabel("Anthropic API key").fill("sk-mock-e2e");
  await page.getByRole("button", { name: "Check and connect key" }).click();
  await expect(page.locator("#ai").getByText("Claude (Anthropic) (in use)")).toBeAttached();

  await openComposer(page);
  await page.getByLabel("Post text").fill(TEXT);
  await press(page, "Rewrite");
  await page.getByRole("button", { name: "Choose a model" }).click();
  await expect(page.getByRole("option", { name: "mock-model", exact: true })).toBeVisible();
  await page.getByRole("option", { name: "claude-mock", exact: true }).click();
  await expect(chat(page).getByText("to Claude (Anthropic) with your own key")).toBeVisible();
  await sendButton(page).click();
  await expect(page.getByTestId("ai-answer")).toHaveText(`Suggestion: ${TEXT}`);
  expect(await responseCalls()).toHaveLength(0);
});

test("nothing is sent until Send, and an answer replaces only the selection", async ({ page }) => {
  await connectKey(page);
  await openComposer(page);

  // Typing, selecting and opening the chat send nothing.
  await page.getByLabel("Post text").fill(TEXT);
  await select(page, MIDDLE);
  await press(page, "Rewrite");
  const panel = chat(page);
  await expect(panel.getByTestId("ai-original")).toHaveText(MIDDLE);
  await panel.getByLabel("How should it read?").fill("Make it friendlier");
  await panel.getByText("See exactly what is sent").click();
  const instruction = panel.getByTestId("ai-sent-instruction");
  await expect(instruction).toContainText("Rewrite the text you are given");
  await expect(instruction).toContainText("The person's instruction: Make it friendlier");
  await expect(panel.getByTestId("ai-sent-message")).toHaveText([MIDDLE]);
  const shown = await instruction.textContent();
  await panel.getByRole("button", { name: "Close writing help" }).click();
  await expect(panel).toHaveCount(0);
  expect(await responseCalls()).toHaveLength(0);

  // The chat is still there. Send makes one call carrying exactly what was shown.
  await select(page, MIDDLE);
  await press(page, "Rewrite");
  await expect(panel.getByLabel("How should it read?")).toHaveValue("Make it friendlier");
  await sendMessage(page);
  await expect(panel.getByTestId("ai-answer")).toHaveText(`Suggestion: ${MIDDLE}`);
  const calls = await responseCalls();
  expect(calls).toHaveLength(1);
  expect(calls[0]!.body!.input).toBe(MIDDLE);
  expect(calls[0]!.body!.instructions).toBe(shown);
  expect(calls[0]!.body!.model).toBe("mock-model");
  await expect(page.getByLabel("Post text")).toHaveValue(TEXT);

  // The next message goes out with the answer before it.
  await panel.getByLabel("What should change?").fill("Shorter, please");
  await sendMessage(page);
  await expect(panel.getByTestId("ai-answer")).toHaveText([
    `Suggestion: ${MIDDLE}`,
    "Suggestion: Shorter, please",
  ]);
  const said = (await responseCalls())[1]!.body!.input as Said[];
  expect(said.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  expect(JSON.stringify(said)).not.toContain("First line stays.");

  await panel.getByRole("button", { name: "Replace the selected text" }).first().click();
  await expect(page.getByLabel("Post text")).toHaveValue(
    `First line stays. Suggestion: ${MIDDLE} Third line stays.`,
  );
  await expect(panel).toHaveCount(0);
  // Nothing was queued because of an AI result.
  expect(
    await withDb((sql) => sql`select count(*)::int as n from social_posts where status <> 'draft'`),
  ).toEqual([{ n: 0 }]);
});

test("the answer appears while it is written, and Stop keeps the part that is there", async ({ page }) => {
  await connectKey(page, "sk-mock-slow");
  await openComposer(page);
  await page.getByLabel("Post text").fill(TEXT);
  await press(page, "Rewrite");
  await sendButton(page).click();
  // The mock pauses for seconds after its first word. Seeing that word alone shows that nothing holds the pieces back.
  const answer = page.getByTestId("ai-answer");
  await expect(answer).toHaveText("Suggestion:");
  await expect(page.getByRole("button", { name: "Replace the whole text" })).toHaveCount(0);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("Stopped. You can still use this part.")).toBeVisible();
  await page.getByRole("button", { name: "Replace the whole text" }).click();
  await expect(page.getByLabel("Post text")).toHaveValue("Suggestion:");
});

test("in the blog editor Rewrite replaces the whole body, and an answer is refused once the text changed", async ({
  page,
}) => {
  await connectKey(page);
  const postId = await withDb(async (sql) => {
    await sql`delete from posts where app_slug = 'e2e-blog'`;
    await sql`delete from apps where slug = 'e2e-blog'`;
    await sql`insert into apps (slug, name, blog_enabled) values ('e2e-blog', 'Blog App', true)`;
    const [row] = await sql`insert into posts (app_slug, slug, title, date, body, status, author_name)
      values ('e2e-blog', 'first', 'First post', '2027-01-05', 'Saved text', 'hidden', 'Ana') returning id`;
    return row!.id as string;
  });
  try {
    await page.goto(`/posts/${postId}`);
    const body = page.getByRole("textbox", { name: "Post text" }).first();
    await body.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Alpha beta gamma");
    await page.keyboard.press("End");

    await press(page, "Rewrite", "ai-body");
    await expect(chat(page).getByTestId("ai-original")).toHaveText("Alpha beta gamma");
    await sendButton(page).click();
    await expect(page.getByTestId("ai-answer")).toHaveText("Suggestion: Alpha beta gamma");
    await page.getByRole("button", { name: "Replace the whole text" }).click();
    await expect(body).toContainText("Suggestion: Alpha beta gamma");

    // Text typed while an answer is waiting: it must not land on that.
    await press(page, "Rewrite", "ai-body");
    await sendButton(page).click();
    await expect(page.getByTestId("ai-answer")).toBeVisible();
    await body.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" extra");
    await page.getByRole("button", { name: "Replace the whole text" }).click();
    await expect(page.getByText("Your text has changed since this chat began")).toBeVisible();
    await expect(body).toContainText("Suggestion: Alpha beta gamma extra");
    await expect(body).not.toContainText("Suggestion: Suggestion");

    // A draft goes where the cursor is when it is inserted.
    await press(page, "Draft", "ai-body");
    await page.getByLabel("What should the text be about?").fill("Tea");
    await sendMessage(page);
    await expect(page.getByTestId("ai-answer")).toBeVisible();
    await body.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" then ");
    await page.getByRole("button", { name: "Insert at the cursor" }).click();
    await expect(body).toContainText(/extra then\s+Suggestion:/);
  } finally {
    await withDb(async (sql) => {
      await sql`delete from posts where app_slug = 'e2e-blog'`;
      await sql`delete from apps where slug = 'e2e-blog'`;
    });
  }
});

test("Shorten past the network limit shows in the live check like any other text", async ({ page }) => {
  await connectKey(page);
  await openComposer(page);
  await page.getByLabel("Post text").fill("word ".repeat(120).trim());
  await openTab(page, "Previews");
  await page.getByRole("button", { name: "Writing help for X" }).click();
  await press(page, "Shorten", "ai-version-x");
  await page.getByText("See exactly what is sent").click();
  await expect(page.getByTestId("ai-sent-instruction")).toContainText("at most 280 characters");
  await sendButton(page).click();
  await page.getByRole("button", { name: "Replace the whole text" }).click();
  await expect(page.getByTestId("counter-x")).toContainText("/ 280");
});

test("without a connected key nothing is sent and the way to Settings is shown", async ({ page }) => {
  await openComposer(page);
  await page.getByLabel("Post text").fill(TEXT);
  await press(page, "Rewrite");
  await expect(page.getByRole("heading", { name: "Connect an AI provider first" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings#ai");
  expect(await responseCalls()).toHaveLength(0);
});

test("a provider failure is plain, keeps the text and offers Try again", async ({ page }) => {
  await connectKey(page, "sk-mock-ratelimit");
  await openComposer(page);
  await page.getByLabel("Post text").fill(TEXT);
  await press(page, "Rewrite");
  await sendButton(page).click();
  await expect(chat(page).getByRole("alert").filter({ hasText: "too many requests" })).toBeVisible();
  await expect(page.getByLabel("Post text")).toHaveValue(TEXT);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.poll(async () => (await responseCalls()).length).toBe(2);
});

test("an answer that breaks off keeps its part and says so", async ({ page }) => {
  await connectKey(page, "sk-mock-breaks");
  await openComposer(page);
  await page.getByLabel("Post text").fill(TEXT);
  await press(page, "Rewrite");
  await sendButton(page).click();
  await expect(chat(page).getByRole("alert")).toBeVisible();
  await expect(page.getByTestId("ai-answer")).toHaveText("Suggestion:");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

for (const theme of THEMES) {
  test(`Settings, the chat and its model menu have no serious accessibility problems and no sideways scroll (${theme})`, async ({
    page,
  }) => {
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    await connectKey(page);
    await openInTheme(page, "/settings", theme);
    await page.waitForLoadState("networkidle");
    expect(await seriousViolations(page), "Settings").toEqual([]);
    expect(await fits()).toBe(true);
    await openInTheme(page, "/compose", theme);
    await page.waitForLoadState("networkidle");
    await page.getByRole("checkbox", { name: /Gridora on X/ }).check();
    await page.getByRole("button", { name: "Writing help", exact: true }).first().click();
    await page.getByLabel("Post text").fill(TEXT);
    await press(page, "Rewrite");
    await page.getByText("See exactly what is sent").click();
    expect(await seriousViolations(page), "before sending").toEqual([]);
    await sendButton(page).click();
    await expect(page.getByRole("button", { name: "Replace the whole text" })).toBeVisible();
    expect(await seriousViolations(page), "an answer").toEqual([]);
    await page.getByRole("button", { name: "Model: mock-model" }).click();
    await expect(page.getByRole("option")).toHaveCount(3);
    expect(await seriousViolations(page), "the model menu").toEqual([]);
    expect(await fits()).toBe(true);
    // Escape closes the menu, then the chat.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("option")).toHaveCount(0);
    await expect(chat(page)).toBeVisible();
    // The menu gives the focus back a moment after it is gone.
    await expect(page.getByRole("button", { name: "Model: mock-model" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(chat(page)).toHaveCount(0);
  });
}
