import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Validator } from "@seriousme/openapi-schema-validator";
import { rateLimitCounters } from "@studio/core/db/schema";
import { jpegWithGps, tinyMp4 } from "@studio/core/media/testing";
import { guardTool } from "@studio/core/tools/guard";
import { hashAppToken } from "@studio/core/tools/grants";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { refusalAnswer } from "./answers";
import { CATALOGUE } from "./catalogue";
import { foreignOrigin, handleMcp, toolOf } from "./mcp";
import { handleRest, openApi } from "./rest";
import { createStudioFixture, type AnyJson, type StudioFixture } from "./testing/fixture";
import { sampleCatalogue } from "./testing/sample";

let fx: StudioFixture;
let owner: string;
let writer: string;
let sample: ReturnType<typeof sampleCatalogue>;

beforeAll(async () => {
  fx = await createStudioFixture();
  owner = (await fx.token()).token;
  writer = (await fx.token({ role: "writer" })).token;
});
afterAll(() => fx.close());
beforeEach(async () => {
  sample = sampleCatalogue();
  await fx.settings({ access: "everyone", readOnly: false, publishing: true });
  await fx.auth.temp.sql`delete from rate_limit_counters`;
});

const origin = () => fx.studio.appUrl;
/** What the two route files of the web app do. */
async function serve(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const mcp = url.pathname === "/mcp";
  const foreign = mcp ? foreignOrigin(request, origin()) : null;
  if (foreign) return foreign;
  const guard = await guardTool(fx.studio.auth, request, mcp ? "mcp" : "api");
  if (!guard.ok) return refusalAnswer(guard.refusal, origin(), request.headers.has("authorization"));
  return mcp
    ? handleMcp(fx.studio, guard.caller, request, sample.catalogue)
    : handleRest(fx.studio, guard.caller, request, url.pathname.replace("/api/v1", ""), sample.catalogue);
}
const rest = async (
  method: string,
  path: string,
  {
    token = owner,
    body,
    headers = {},
  }: { token?: string | null; body?: unknown; headers?: Record<string, string> } = {},
) => {
  const response = await serve(
    new Request(`${origin()}/api/v1${path}`, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }),
  );
  return { status: response.status, headers: response.headers, body: (await response.json()) as AnyJson };
};

async function client(token: string, mode: "legacy" | "modern") {
  const c = new Client(
    { name: "test-client", version: "1.0.0" },
    { versionNegotiation: { mode: mode === "legacy" ? "legacy" : { pin: "2026-07-28" } } },
  );
  await c.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", origin()), {
      authProvider: { token: async () => token },
      fetch: (url, init) => serve(new Request(url as string, init)),
    }),
  );
  return c;
}
const errorOf = (result: { isError?: boolean; content: unknown }) => {
  expect(result.isError).toBe(true);
  return JSON.parse((result.content as { text: string }[])[0]!.text).error;
};

describe("the REST API", () => {
  it("answers a token, and gives 401 with the way to sign in to a cookie or nothing", async () => {
    expect((await rest("GET", "/items")).body).toMatchObject({ ids: ["a1"], nextCursor: null });
    for (const headers of [{}, { cookie: "studio_session=x" }] as Record<string, string>[]) {
      const none = await rest("GET", "/items", { token: null, headers });
      expect(none).toMatchObject({
        status: 401,
        body: { error: { code: "signed_out", requestId: expect.any(String) } },
      });
      expect(none.headers.get("www-authenticate")).toBe(
        `Bearer scope="read write publish docs", resource_metadata="${origin()}/.well-known/oauth-protected-resource/mcp"`,
      );
    }
    expect(
      (await rest("GET", "/items", { token: "ivz_pat_wrong-token" })).headers.get("www-authenticate"),
    ).toContain('error="invalid_token"');
  });

  it("names the field that is missing or unknown, with 400", async () => {
    expect(await rest("POST", "/items", { body: {} })).toMatchObject({
      status: 400,
      body: { error: { code: "invalid_input", problems: [{ field: "title" }] } },
    });
    expect(await rest("POST", "/items", { body: { title: "x", colour: 1 } })).toMatchObject({
      status: 400,
      body: { error: { problems: [{ field: "colour" }] } },
    });
    expect(await rest("POST", "/items", { body: "[1]" })).toMatchObject({ status: 400 });
  });

  it("gives 404 and 405 in the same shape", async () => {
    expect(await rest("GET", "/nothing")).toMatchObject({
      status: 404,
      body: { error: { code: "not_found", message: expect.any(String) } },
    });
    const wrong = await rest("PUT", "/items", { body: {} });
    expect(wrong).toMatchObject({ status: 405, body: { error: { code: "method_not_allowed" } } });
    expect(wrong.headers.get("allow")).toBe("GET, POST");
  });

  it("reads numbers, switches and lists from the address, and the ID only from the path", async () => {
    const r = await rest("GET", "/items?limit=1&tags=a&tags=b&open=true");
    expect(JSON.parse(r.body.seen)).toEqual({ tags: ["a", "b"], open: true });
    expect(await rest("GET", "/items?limit=101")).toMatchObject({
      status: 400,
      body: { error: { problems: [{ field: "limit" }] } },
    });
    expect((await rest("POST", "/items/real/show", { body: { id: "other" } })).body.id).toBe("real");
  });

  it("shows every item once while pages are read and an item is added", async () => {
    sample.state.items = Array.from({ length: 7 }, (_, i) => ({ id: `i${i}`, at: i + 10 }));
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const { body }: { body: AnyJson } = await rest(
        "GET",
        `/items?limit=3${cursor ? `&cursor=${cursor}` : ""}`,
      );
      seen.push(...body.ids);
      cursor = body.nextCursor;
      if (seen.length === 3) sample.state.items.push({ id: "new", at: 99 });
    } while (cursor);
    expect(seen).toEqual(["i6", "i5", "i4", "i3", "i2", "i1", "i0"]);
    expect(await rest("GET", "/items?cursor=%25%25")).toMatchObject({
      status: 400,
      body: { error: { problems: [{ field: "cursor" }] } },
    });
  });

  it("never shows a stack trace", async () => {
    const r = await rest("POST", "/items", { body: { title: "break" } });
    expect(r).toMatchObject({ status: 500, body: { error: { code: "unexpected" } } });
    expect(JSON.stringify(r.body)).not.toContain("secret detail");
  });

  it("says how long to wait after too many calls", async () => {
    await rest("GET", "/items");
    await fx.auth.temp.sql`update rate_limit_counters set hits = 120 where bucket = 'tool-calls'`;
    const r = await rest("GET", "/items");
    expect(r).toMatchObject({ status: 429, body: { error: { code: "rate_limited" } } });
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("repeat keys", () => {
  const create = (title: string, key = "retry-0001") =>
    rest("POST", "/items", { body: { title }, headers: { "idempotency-key": key } });

  it("give the first answer again without acting again; other content is refused", async () => {
    const first = await create("One", "retry-same");
    expect(await create("One", "retry-same")).toMatchObject({ status: 200, body: first.body });
    expect(sample.state.runs).toBe(1);
    expect(await create("Two", "retry-same")).toMatchObject({
      status: 409,
      body: { error: { code: "repeat_key_reused" } },
    });
    expect(sample.state.runs).toBe(1);
  });

  it("belong to one credential", async () => {
    await create("One", "retry-mine");
    await rest("POST", "/items", {
      token: writer,
      body: { title: "One" },
      headers: { "idempotency-key": "retry-mine" },
    });
    expect(sample.state.runs).toBe(2);
  });

  it("say so while the first call is still running", async () => {
    let go = () => {};
    sample.state.hold = new Promise((resolve) => (go = resolve));
    const first = create("Slow", "retry-slow");
    await expect.poll(() => sample.state.runs).toBe(1);
    expect(await create("Slow", "retry-slow")).toMatchObject({
      status: 409,
      body: { error: { code: "in_progress" } },
    });
    go();
    expect((await first).status).toBe(200);
    expect(sample.state.runs).toBe(1);
  });

  it("can be used again after a refusal, which changed nothing", async () => {
    expect(await create("refuse", "retry-refused")).toMatchObject({
      status: 409,
      body: { error: { code: "conflict" } },
    });
    await create("refuse", "retry-refused");
    expect(sample.state.runs).toBe(2);
    expect(await create("x", "short")).toMatchObject({ status: 400 });
  });
});

describe.each(["modern", "legacy"] as const)("MCP with a %s client", (mode) => {
  it("lists the tools and calls one, with typed output", async () => {
    const c = await client(owner, mode);
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name)).toEqual(["list_items", "create_item", "show_item", "delete_item"]);
    const r = await c.callTool({
      name: "create_item",
      arguments: { title: "One", repeatKey: `mcp-retry-${mode}` },
    });
    expect(r.structuredContent).toEqual({ id: "item-1" });
    await c.callTool({ name: "create_item", arguments: { title: "One", repeatKey: `mcp-retry-${mode}` } });
    expect(sample.state.runs).toBe(1);
    await c.close();
  });

  it("keeps nothing between two calls, so a restart in between does not matter", async () => {
    const c = await client(owner, mode);
    sample = sampleCatalogue();
    expect((await c.callTool({ name: "list_items", arguments: {} })).structuredContent).toMatchObject({
      ids: ["a1"],
    });
    await c.close();
  });

  it("shows only what the caller may use, and refuses a hidden tool that is called anyway", async () => {
    const names = async (token: string) => {
      const c = await client(token, mode);
      const list = (await c.listTools()).tools.map((t) => t.name);
      await c.close();
      return list;
    };
    expect(await names(writer)).toEqual(["list_items", "create_item"]);
    expect(await names((await fx.token({ role: "viewer" })).token)).toEqual(["list_items"]);
    expect(await names((await fx.token({ scopes: ["read"] })).token)).toEqual(["list_items"]);
    await fx.settings({ publishing: false });
    expect(await names(owner)).toEqual(["list_items", "create_item", "delete_item"]);
    await fx.settings({ readOnly: true });
    expect(await names(owner)).toEqual(["list_items"]);
    const c = await client(owner, mode);
    expect(errorOf(await c.callTool({ name: "create_item", arguments: { title: "x" } }))).toMatchObject({
      code: "tools_read_only",
    });
    expect(sample.state.runs).toBe(0);
    await expect(c.callTool({ name: "no_such_tool", arguments: {} })).rejects.toThrow(/no tool called/);
    await c.close();
  });

  it("gives a refused call the same code and message as the REST API", async () => {
    const c = await client(owner, mode);
    const same = async (name: string, args: Record<string, unknown>, method: string, path: string) => {
      const viaMcp = errorOf(await c.callTool({ name, arguments: args }));
      const viaRest = (await rest(method, path, { body: args })).body.error;
      expect({ ...viaMcp, requestId: null }).toEqual({ ...viaRest, requestId: null });
      return viaMcp.code;
    };
    expect(await same("create_item", { title: "refuse" }, "POST", "/items")).toBe("conflict");
    expect(await same("create_item", {}, "POST", "/items")).toBe("invalid_input");
    expect(await same("create_item", { title: "break" }, "POST", "/items")).toBe("unexpected");
    await fx.settings({ publishing: false });
    expect(await same("show_item", { id: "1" }, "POST", "/items/1/show")).toBe("publishing_off");
    await c.close();
  });
});

describe("the MCP address", () => {
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    serve(
      new Request(`${origin()}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${owner}`,
          ...headers,
        },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
  const call = (name: string) => ({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: { id: "1" } },
  });

  it("refuses a web page of another site before anything else, and lets the Studio's own through", async () => {
    for (const foreign of [
      "https://evil.example",
      "null",
      `${origin()}.evil.example`,
      origin().replace("https", "http"),
    ])
      expect((await post(call("list_items"), { origin: foreign })).status).toBe(403);
    expect((await post(call("list_items"), { origin: origin() })).status).toBe(200);
  });

  it("leads a client without access to the sign-in", async () => {
    const r = await post(call("list_items"), { authorization: "" });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain("resource_metadata=");
  });

  it("asks an app that signed in for the missing scope with 403, and records it", async () => {
    const { memberId } = await fx.token({ role: "editor" });
    const db = fx.auth.temp.sql;
    await db`insert into oauth_clients (client_id, kind, name, redirect_uris) values ('c1','registered','Claude','{}') on conflict do nothing`;
    const [grant] =
      await db`insert into oauth_grants (client_id, member_id, client_name, scopes, created_at) values ('c1', ${memberId}, 'Claude', '{read}', ${fx.auth.clock.now}) returning id`;
    const access = "ivz_at_test-access-of-a-connected-app";
    await db`insert into oauth_tokens (token_hash, grant_id, kind, expires_at) values (${hashAppToken(fx.studio.auth.secret, "access", access)}, ${grant!.id}, 'access', ${new Date(fx.auth.clock.now.getTime() + 3_600_000)})`;
    const r = await post(call("show_item"), { authorization: `Bearer ${access}` });
    expect(r.status).toBe(403);
    expect(r.headers.get("www-authenticate")).toMatch(/error="insufficient_scope".*scope="read publish"/);
    const [entry] =
      await db`select details, target_label from activity_log where action = 'access.refused' order by id desc limit 1`;
    expect(entry).toMatchObject({
      target_label: "show_item",
      details: { via: { kind: "mcp", name: "Claude" } },
    });
  });

  it("refuses a body that is not JSON or too large", async () => {
    expect((await post("{")).status).toBe(400);
    expect((await post("x".repeat(6 * 1024 * 1024 + 1))).status).toBe(413);
  });

  it("answers a client of 2025 in plain JSON, also one that sends an image near the limit", async () => {
    const r = await post({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    expect(r.headers.get("content-type")).toContain("application/json");
    expect(((await r.json()) as AnyJson).result.tools).toHaveLength(4);
    const large = { name: "create_item", arguments: { title: "x".repeat(5.5 * 1024 * 1024) } };
    const sent = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: large });
    expect(sent.status).toBe(200);
  });

  it("takes one message per request, so many calls cannot count as one", async () => {
    const call = {
      jsonrpc: "2.0",
      method: "tools/call",
      params: { name: "create_item", arguments: { title: "x" } },
    };
    const r = await post([
      { ...call, id: 1 },
      { ...call, id: 2 },
    ]);
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: { code: -32600 } });
    expect(sample.state.runs).toBe(0);
  });

  it("holds no stream open for a client that wants to listen", async () => {
    const r = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "subscriptions/listen",
      params: {
        filter: { toolsListChanged: true },
        _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
      },
    });
    expect(await r.text()).toContain("error");
  });
});

describe("marks and descriptions", () => {
  it("tell what only reads, what destroys and what the public sees", () => {
    const marks = Object.fromEntries(sample.catalogue.map((o) => [o.name, toolOf(o).annotations]));
    expect(marks.list_items).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    });
    expect(marks.delete_item).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(marks.show_item).toMatchObject({ readOnlyHint: false, openWorldHint: true });
  });

  it("make a valid OpenAPI 3.1 document that holds every operation and field", async () => {
    for (const catalogue of [sample.catalogue, CATALOGUE]) {
      const document = openApi(origin(), catalogue);
      const result = await new Validator().validate(structuredClone(document) as never);
      expect(result.errors ?? []).toEqual([]);
      const ids = Object.values(document.paths).flatMap((methods) =>
        Object.values(methods).map((m: AnyJson) => m.operationId),
      );
      expect(ids.sort()).toEqual([...catalogue.map((o) => o.name), "upload_file"].sort());
    }
    expect(JSON.stringify(openApi(origin(), sample.catalogue))).toContain('"tags"');
  });
});

describe("a file as the raw body", () => {
  const clip = tinyMp4({ width: 640, height: 360, seconds: 2 });
  const upload = async (
    body: Buffer | string | ReadableStream,
    headers: Record<string, string> = {},
    token = owner,
  ) => {
    const response = await serve(
      new Request(`${origin()}/api/v1/media`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "x-app": "gridora",
          "x-file-name": "clip.mp4",
          ...headers,
        },
        body,
        ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
      } as RequestInit),
    );
    return { status: response.status, body: (await response.json()) as AnyJson };
  };

  it("takes a video and a photo like the browser: checked, cleaned and in Files", async () => {
    const video = await upload(clip);
    expect(video).toMatchObject({
      status: 200,
      body: { app: "gridora", mimeType: "video/mp4", fileName: "clip.mp4" },
    });
    const photo = await jpegWithGps(640, 480);
    const headers = {
      "x-file-name": encodeURIComponent("Lager Köln.jpg"),
      "x-description": encodeURIComponent("Regale in Köln"),
    };
    const image = await upload(photo, headers);
    expect(image).toMatchObject({ status: 200, body: { fileName: "Lager Köln.jpg", width: 640 } });
    for (const kept of fx.store.files.values()) expect(kept.includes("TestPhone")).toBe(false);
    const files = await fx.ok(owner, "list_files");
    expect(files.files.map((f: { id: string }) => f.id).sort()).toEqual(
      [video.body.id, image.body.id].sort(),
    );
    expect(files.files.find((f: { id: string }) => f.id === image.body.id).description).toBe(
      "Regale in Köln",
    );
  });

  it("keeps one file for a repeated upload, and refuses the key for another file", async () => {
    const key = { "idempotency-key": "upload-once-1" };
    const first = await upload(clip, key);
    expect((await upload(clip, key)).body).toEqual(first.body);
    expect(await upload(await jpegWithGps(64, 64), key)).toMatchObject({
      status: 409,
      body: { error: { code: "repeat_key_reused" } },
    });
  });

  it("refuses what the browser upload refuses, and an app the member cannot see like one that is not there", async () => {
    expect((await upload("<svg onload=alert(1)>", { "x-file-name": "a.svg" })).status).toBeGreaterThanOrEqual(
      400,
    );
    expect(await upload(clip, { "x-app": "" })).toMatchObject({
      status: 400,
      body: { error: { problems: [{ field: "app" }] } },
    });
    const limited = (await fx.token({ role: "editor", memberApps: ["stackly"] })).token;
    const hidden = await upload(clip, {}, limited);
    const missing = await upload(clip, { "x-app": "no-such-app" }, limited);
    expect(hidden.status).toBe(404);
    expect({ ...missing.body.error, requestId: 0 }).toEqual({ ...hidden.body.error, requestId: 0 });
    expect(await upload(clip, { "x-app": "company" }, limited)).toMatchObject({
      status: 200,
      body: { app: null },
    });
  });

  it("are read two at a time for one tool, and counted before they are read", async () => {
    const busy = (await fx.token()).token;
    let go = () => {};
    const wait = new Promise<void>((resolve) => (go = resolve));
    let begun = 0;
    const slow = () =>
      new ReadableStream(
        {
          async pull(controller) {
            begun += 1;
            await wait;
            controller.enqueue(new Uint8Array(clip));
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );
    const running = [upload(slow(), {}, busy), upload(slow(), {}, busy)];
    await expect.poll(() => begun).toBe(2);
    expect((await upload(clip, {}, busy)).status).toBe(429);
    // Another tool is not held up.
    expect((await upload(clip)).status).toBe(200);
    go();
    expect((await Promise.all(running)).map((r) => r.status)).toEqual([200, 200]);
    expect((await upload(clip, {}, busy)).status).toBe(200);

    await fx.auth.db
      .update(rateLimitCounters)
      .set({ hits: 30 })
      .where(eq(rateLimitCounters.bucket, "tool-changes"));
    const { body, wasRead } = watched();
    expect((await upload(body, {}, busy)).status).toBe(429);
    expect(wasRead()).toBe(false);
    await fx.auth.db.delete(rateLimitCounters);
  });

  /** A body that knows whether anyone read it. */
  const watched = () => {
    let read = false;
    const body = new ReadableStream(
      {
        pull(controller) {
          read = true;
          controller.enqueue(new Uint8Array(10));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    return { body, wasRead: () => read };
  };

  it("is refused before the file is read when the tool may not upload", async () => {
    const viewer = (await fx.token({ role: "viewer" })).token;
    const { body, wasRead } = watched();
    expect((await upload(body, {}, viewer)).status).toBe(403);
    expect(wasRead()).toBe(false);
  });
});
