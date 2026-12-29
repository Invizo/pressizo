import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { connectionsText as c } from "../apps/web/src/lib/connections-text";
import { THEMES, openInTheme, seriousViolations } from "./axe";
import { withDb } from "./db";
import { OWNER, clearMail, readCode, resetSignInLimits } from "./signin-helpers";

/** The page that asks whether a tool may use the Studio (specs/external-access). The tool is a server in this file. */

type Settings = { access: string; readOnly: boolean; publishing: boolean };
const RESOURCE = (origin: string) => `${origin}/mcp`;

let tool: Server;
/** Where the tool waits for the answer. Its port is not the one it registered, as with a real program. */
let returnAddress: string;
let answers: URL[] = [];
let clientId: string;
let settingsBefore: Settings | null = null;

const saveSettings = (value: Settings | null) =>
  withDb(async (sql) => {
    if (value === null) await sql`delete from settings where key = 'tools.access'`;
    else
      await sql`insert into settings (key, value) values ('tools.access', ${sql.json(value)})
                on conflict (key) do update set value = excluded.value`;
  });

test.beforeAll(async ({ playwright, baseURL }) => {
  tool = createServer((request, response) => {
    if (request.url?.startsWith("/callback"))
      answers.push(new URL(request.url, `http://${request.headers.host}`));
    response.setHeader("content-type", "text/html");
    response.end("<!doctype html><title>The tool</title><h1>The tool has its answer</h1>");
  });
  await new Promise<void>((resolve) => tool.listen(0, "127.0.0.1", resolve));
  returnAddress = `http://127.0.0.1:${(tool.address() as AddressInfo).port}/callback`;
  settingsBefore = await withDb(
    async (sql) => (await sql`select value from settings where key = 'tools.access'`)[0]?.value ?? null,
  );
  await saveSettings({ access: "everyone", readOnly: false, publishing: false });
  // Repeated runs share one count, because no proxy names an address here.
  await withDb((sql) => sql`delete from rate_limit_counters where bucket like '%register%'`);
  const api = await playwright.request.newContext({ baseURL });
  const registered = await api.post("/oauth/register", {
    data: { client_name: "Test Tool", redirect_uris: ["http://127.0.0.1/callback"] },
  });
  expect(registered.status()).toBe(201);
  clientId = ((await registered.json()) as { client_id: string }).client_id;
  await api.dispose();
});
test.afterAll(async () => {
  await saveSettings(settingsBefore);
  await withDb((sql) => sql`delete from oauth_clients where client_id = ${clientId ?? ""}`);
  await new Promise((resolve) => tool.close(resolve));
});
test.beforeEach(async () => {
  answers = [];
  await saveSettings({ access: "everyone", readOnly: false, publishing: false });
});

const newVerifier = () => randomBytes(32).toString("base64url");
function link(origin: string, verifier: string, over: Record<string, string> = {}): string {
  return `/oauth/authorize?${new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: returnAddress,
    state: "state-1",
    scope: "read write publish",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: RESOURCE(origin),
    ...over,
  })}`;
}
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const TITLE = "Allow “Test Tool” to use your Studio?";

for (const theme of THEMES)
  test(`the page says who asks, where the answer goes and for what (${theme})`, async ({ page, baseURL }) => {
    await openInTheme(page, link(baseURL!, newVerifier()), theme);
    await expect(page.locator("h1")).toHaveText(TITLE);
    const main = page.locator("main");
    await expect(main).toContainText("calls itself by this name");
    await expect(main).toContainText(new URL(returnAddress).host);
    await expect(main).toContainText(OWNER);
    await expect(page.getByRole("checkbox", { name: /^Read/ })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: /^Write/ })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: /^Publish/ })).not.toBeChecked();
    await expect(main).toContainText("Publishing by tools is off in this Studio now");
    expect(await seriousViolations(page)).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    // Touch targets, where the page is used with a finger.
    if ((page.viewportSize()?.width ?? 0) < 500)
      for (const box of await page.locator("main button, main label").all())
        expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });

test("Allow with fewer scopes gives the tool a code for exactly those", async ({
  page,
  baseURL,
  request,
}) => {
  const verifier = newVerifier();
  await page.goto(link(baseURL!, verifier));
  await page.getByRole("checkbox", { name: /^Write/ }).uncheck();
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("The tool has its answer");
  const answer = answers.at(-1)!.searchParams;
  expect(answer.get("state")).toBe("state-1");
  expect(answer.get("iss")).toBe(new URL(baseURL!).origin);
  const exchanged = await request.post("/oauth/token", {
    form: {
      grant_type: "authorization_code",
      client_id: clientId,
      redirect_uri: returnAddress,
      code: answer.get("code")!,
      code_verifier: verifier,
    },
  });
  expect(exchanged.status()).toBe(200);
  expect(((await exchanged.json()) as { scope: string }).scope).toBe("read");
});

test("Do not allow tells the tool, and nothing is stored", async ({ page, baseURL }) => {
  const count = () =>
    withDb(async (sql) => (await sql`select count(*)::int as n from oauth_codes`)[0]!.n as number);
  const before = await count();
  await page.goto(link(baseURL!, newVerifier()));
  await page.getByRole("button", { name: "Do not allow" }).click();
  await expect(page.locator("h1")).toHaveText("The tool has its answer");
  expect(answers.at(-1)!.searchParams.get("error")).toBe("access_denied");
  expect(answers.at(-1)!.searchParams.get("state")).toBe("state-1");
  expect(await count()).toBe(before);
});

test("an unknown return address and an unknown tool stay on a page of the Studio", async ({
  page,
  baseURL,
}) => {
  for (const [over, title] of [
    [{ redirect_uri: returnAddress.replace("/callback", "/other") }, "This request was stopped"],
    [{ client_id: "ivz_client_AAAAAAAAAAAAAAAAAAAAAA" }, "The Studio does not know this tool"],
  ] as const) {
    await page.goto(link(baseURL!, newVerifier(), over));
    await expect(page.locator("h1")).toHaveText(title);
    expect(new URL(page.url()).pathname).toBe("/oauth/authorize");
    await expect(page.getByRole("button", { name: "Allow", exact: true })).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  }
  expect(answers).toEqual([]);
});

test("a code names its connection, and is refused for everyone but its member", async ({ page, baseURL }) => {
  const codes = { mine: "abcdefghjkmnpqrs", other: "stuvwxyz23456789" };
  await withDb(async (sql) => {
    await sql`insert into members (email, name, role_id)
      select 'consent-other@example.com', 'Olga Example', id from roles where built_in_key = 'writer'`;
    for (const [code, email] of [
      [codes.mine, OWNER],
      [codes.other, "consent-other@example.com"],
    ] as const)
      await sql`insert into tool_connections (code, member_id, name, scopes)
        select ${code}, id, 'Shop texts', ${["read"]} from members where email = ${email}`;
  });
  try {
    await page.goto(link(baseURL!, newVerifier(), { resource: `${RESOURCE(baseURL!)}/${codes.mine}` }));
    await expect(page.locator("h1")).toHaveText(TITLE);
    await expect(page.locator("main")).toContainText("Shop texts");
    await expect(page.getByRole("checkbox", { name: /^Write/ })).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
    await page.goto(link(baseURL!, newVerifier(), { resource: `${RESOURCE(baseURL!)}/${codes.other}` }));
    await expect(page.locator("h1")).toHaveText("This code is not for you");
    await expect(page.getByRole("button", { name: "Allow", exact: true })).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);
  } finally {
    await withDb(async (sql) => {
      await sql`delete from tool_connections where code = any(${Object.values(codes)})`;
      await sql`delete from members where email = 'consent-other@example.com'`;
    });
  }
});

test("docs for a tool that is signed in: one choice on the page, and its next list has the tools", async ({
  page,
  baseURL,
  request,
}) => {
  const code = "abcdefghjkmnpqrt";
  const wanted = ["list_docs", "create_doc", "get_table", "add_table_rows"];
  await withDb(
    (sql) => sql`insert into tool_connections (code, member_id, created_by, name, scopes)
      select ${code}, id, id, 'My laptop', ${["read", "write"]} from members where email = ${OWNER}`,
  );
  let access = "";
  const mcp = async (method: string, params: Record<string, unknown> = {}) => {
    const answer = await request.post(`/mcp/${code}`, {
      headers: {
        authorization: `Bearer ${access}`,
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
      },
      data: { jsonrpc: "2.0", id: 1, method, params },
    });
    expect(answer.status()).toBe(200);
    return ((await answer.json()) as { result: Record<string, unknown> }).result;
  };
  const names = async () => {
    const { tools } = (await mcp("tools/list")) as { tools: { name: string }[] };
    return tools.map((one) => one.name);
  };
  try {
    const verifier = newVerifier();
    const resource = `${RESOURCE(baseURL!)}/${code}`;
    await page.goto(link(baseURL!, verifier, { resource, scope: "read write publish docs" }));
    await page.getByRole("button", { name: "Allow", exact: true }).click();
    await expect.poll(() => answers.length).toBe(1);
    const token = await request.post("/oauth/token", {
      form: {
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: returnAddress,
        code: answers[0]!.searchParams.get("code")!,
        code_verifier: verifier,
        resource,
      },
    });
    access = ((await token.json()) as { access_token: string }).access_token;
    const before = await names();
    expect(before).toEqual(expect.arrayContaining(["list_projects", "create_task"]));
    expect(before.filter((name) => wanted.includes(name))).toEqual([]);
    const info = await mcp("tools/call", { name: "studio_info", arguments: {} });
    expect(JSON.stringify(info.structuredContent)).toContain("press Change next to the connection");

    await page.goto("/api-and-mcp");
    await page.getByRole("button", { name: c.changeLabel("My laptop", null) }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("checkbox", { name: /^Docs/ }).check();
    await expect(dialog.getByRole("checkbox", { name: c.alsoFor("Docs", "Test Tool") })).toBeChecked();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    expect(await seriousViolations(page)).toEqual([]);
    await dialog.getByRole("button", { name: c.save }).click();
    await expect(page.getByText(c.givenToast("My laptop", "Test Tool"), { exact: true })).toBeVisible();

    expect((await names()).filter((name) => wanted.includes(name)).sort()).toEqual([...wanted].sort());
    const made = await mcp("tools/call", {
      name: "create_doc",
      arguments: { title: "Made by a tool", text: "It was signed in before docs were allowed." },
    });
    expect(made.isError ?? false).toBe(false);
    const { id } = made.structuredContent as { id: string };
    await page.goto(`/docs/${id}`);
    await expect(page.locator("main")).toContainText("It was signed in before docs were allowed.");
  } finally {
    await withDb(async (sql) => {
      await sql`delete from docs where title = 'Made by a tool'`;
      await sql`delete from tool_connections where code = ${code}`;
    });
  }
});

test("a tool that asks without PKCE gets an error", async ({ page, baseURL }) => {
  await page.goto(link(baseURL!, newVerifier(), { code_challenge_method: "plain" }));
  await expect(page.locator("h1")).toHaveText("The tool has its answer");
  expect(answers.at(-1)!.searchParams.get("error")).toBe("invalid_request");
});

test("while tools are off the page says so and offers nothing to allow", async ({ page, baseURL }) => {
  await saveSettings({ access: "off", readOnly: false, publishing: false });
  await page.goto(link(baseURL!, newVerifier()));
  await expect(page.locator("h1")).toHaveText("Tools are off in this Studio");
  await expect(page.getByRole("link", { name: "Open API & MCP" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Allow", exact: true })).toHaveCount(0);
});

test("nothing can be allowed during a role preview", async ({ page, baseURL }) => {
  await page.goto("/team/roles");
  const writer = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Writer" }) });
  await writer.getByRole("button", { name: "Preview as Writer" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  try {
    await page.goto(link(baseURL!, newVerifier()));
    await expect(page.locator("h1")).toHaveText("End the role preview first");
    await expect(page.getByRole("button", { name: "Allow", exact: true })).toHaveCount(0);
  } finally {
    await page.goto("/");
    await page.getByRole("button", { name: "Exit preview" }).click();
    await expect(page.locator("[data-preview-banner]")).toHaveCount(0);
  }
});

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the member signs in first and comes back to the same request", async ({ page, baseURL }) => {
    await resetSignInLimits();
    await clearMail(OWNER);
    const address = link(baseURL!, newVerifier());
    await page.goto(address);
    await expect(page.locator("h1")).toHaveText("Sign in");
    await page.getByLabel("Email address").fill(OWNER);
    await page.getByRole("button", { name: "Email me a code" }).click();
    await page.getByLabel("6-digit code").fill(await readCode(OWNER));
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.locator("h1")).toHaveText(TITLE);
    expect(new URL(page.url()).search).toBe(new URL(address, baseURL).search);
  });

  test("a way back to another site is ignored", async ({ page }) => {
    await resetSignInLimits();
    await clearMail(OWNER);
    await page.goto("/sign-in?next=%2F%5Cother.example");
    await page.getByLabel("Email address").fill(OWNER);
    await page.getByRole("button", { name: "Email me a code" }).click();
    await page.getByLabel("6-digit code").fill(await readCode(OWNER));
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.locator("h1")).toHaveText("Home");
  });
});
