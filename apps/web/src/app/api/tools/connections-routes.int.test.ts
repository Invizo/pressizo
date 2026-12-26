import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, apps, toolConnections } from "@studio/core/db/schema";
import { setToolSettings, type ToolSettings } from "@studio/core/tools/access";
import { createWebFixture, WEB_APP_URL, type SignedIn, type WebFixture } from "../../../testing/web-fixture";

type Handler = (request: Request) => Promise<Response>;
type With<T> = (request: Request, context: { params: Promise<T> }) => Promise<Response>;
type Made = { made: { id: string; code: string; memberId: string }[] };

let fx: WebFixture;
let owner: SignedIn;
let admin: SignedIn;
let editor: SignedIn;
let writer: SignedIn;
let createOwn: Handler;
let createFor: Handler;
let change: With<{ id: string }>;
let end: With<{ id: string }>;
let mcp: With<{ code: string }>;
let mcpWithoutCode: Handler;
let metadata: With<{ code: string }>;
let register: Handler;
let token: Handler;
let consent: Handler;
let before: Set<unknown>;

beforeAll(async () => {
  fx = await createWebFixture();
  owner = await fx.signIn("owner");
  admin = await fx.signIn("admin");
  editor = await fx.signIn("editor");
  writer = await fx.signIn("writer", ["shop"]);
  await fx.auth.db.insert(apps).values([
    { slug: "shop", name: "Shop" },
    { slug: "notes", name: "Notes" },
  ]);
  ({ POST: createOwn } = await import("./connections/route"));
  ({ POST: createFor } = await import("./connections/members/route"));
  ({ PATCH: change, DELETE: end } = await import("./connections/[id]/route"));
  ({ POST: mcp } = await import("../../mcp/[code]/route"));
  ({ POST: mcpWithoutCode } = await import("../../mcp/route"));
  ({ GET: metadata } = await import("../../.well-known/oauth-protected-resource/mcp/[code]/route"));
  ({ POST: register } = await import("../../oauth/register/route"));
  ({ POST: token } = await import("../../oauth/token/route"));
  ({ POST: consent } = await import("../oauth/consent/route"));
});
afterAll(() => fx.close());

const allow = (value: Partial<ToolSettings>) =>
  setToolSettings(
    fx.auth.db,
    { memberId: owner.memberId, email: "owner@example.com", name: "Test owner", ip: null },
    { access: "everyone", readOnly: false, publishing: false, ...value },
  );
beforeEach(async () => {
  await fx.auth.db.delete(toolConnections);
  await allow({});
  await fx.auth.temp.sql`update sessions set preview_role_id = null`;
  before = new Set((await fx.auth.db.select().from(activityLog)).map((row) => row.id));
});

const LIMITS = { name: "Claude", scopes: ["read", "write"], days: null, apps: null };
const send = (path: string, who: SignedIn | null, method: string, body?: unknown) =>
  fx.request(path, who, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
  });
const own = (who: SignedIn | null, body: unknown = LIMITS) =>
  createOwn(send("/api/tools/connections", who, "POST", body));
const forMembers = (who: SignedIn | null, members: SignedIn[], body: object = LIMITS) =>
  createFor(
    send("/api/tools/connections/members", who, "POST", { ...body, members: members.map((m) => m.memberId) }),
  );
const params = <T>(value: T) => ({ params: Promise.resolve(value) });
const patch = (who: SignedIn, id: string, body: unknown) =>
  change(send(`/api/tools/connections/${id}`, who, "PATCH", body), params({ id }));
const remove = (who: SignedIn, id: string) =>
  end(send(`/api/tools/connections/${id}`, who, "DELETE"), params({ id }));
const madeBy = async (res: Response) => {
  expect(res.status).toBe(201);
  return ((await res.json()) as Made).made;
};
const rows = () => fx.auth.db.select().from(toolConnections);
const refusals = async () =>
  (await fx.auth.db.select().from(activityLog)).filter(
    (r) => r.action === "access.refused" && !before.has(r.id),
  );

describe("creating connections", () => {
  it("a manager makes one for each person, with different codes", async () => {
    const made = await madeBy(await forMembers(admin, [editor, writer]));
    expect(made.map((m) => m.memberId)).toEqual([editor.memberId, writer.memberId]);
    expect(new Set(made.map((m) => m.code)).size).toBe(2);
    expect((await rows()).map((r) => r.createdBy)).toEqual([admin.memberId, admin.memberId]);
  });

  it("without Manage connections: refused with 403, recorded, and nothing is made", async () => {
    expect((await forMembers(editor, [writer])).status).toBe(403);
    expect((await forMembers(null, [writer])).status).toBe(401);
    expect(await rows()).toEqual([]);
    expect((await refusals()).map((r) => [r.memberId, r.details])).toEqual([
      [editor.memberId, { permission: "workspace.tools", status: 403, reason: "forbidden" }],
    ]);
  });

  it("an Admin cannot make one for an Owner, and that is recorded too", async () => {
    expect((await forMembers(admin, [writer, owner])).status).toBe(403);
    expect(await rows()).toEqual([]);
    expect(await refusals()).toHaveLength(1);
    expect((await forMembers(owner, [admin, owner])).status).toBe(201);
  });

  it("a member makes their own while the setting lets them, and only for themselves", async () => {
    const [made] = await madeBy(await own(writer, { ...LIMITS, members: [editor.memberId] }));
    expect(made!.memberId).toBe(writer.memberId);
    await allow({ access: "chosen", roles: [], members: [writer.memberId] });
    expect((await own(writer)).status).toBe(201);
    const res = await own(editor);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("tools_not_chosen");
    expect((await own({ ...writer, csrf: "wrong" })).status).toBe(403);
  });

  it("names the field that is wrong", async () => {
    for (const [body, field] of [
      [{ ...LIMITS, name: "" }, "name"],
      [{ ...LIMITS, scopes: [] }, "scopes"],
      [{ ...LIMITS, days: 0 }, "days"],
      [{ ...LIMITS, apps: ["notes"] }, "apps"],
    ] as const) {
      const res = await own(writer, body);
      expect(res.status, field).toBe(400);
      expect(((await res.json()) as { field: string }).field).toBe(field);
    }
    expect(((await (await forMembers(admin, [])).json()) as { field: string }).field).toBe("members");
  });
});

describe("changing and ending", () => {
  it("a manager narrows, pauses and ends; the member can only end", async () => {
    const { id } = (await madeBy(await forMembers(admin, [writer])))[0]!;
    expect((await patch(admin, id, { scopes: ["read"], paused: true })).status).toBe(200);
    expect((await rows())[0]).toMatchObject({ scopes: ["read"], pausedAt: expect.any(Date) });
    expect((await patch(writer, id, { paused: false })).status).toBe(403);
    expect((await patch(editor, id, { paused: false })).status).toBe(404);
    expect((await refusals()).map((r) => r.memberId)).toEqual([writer.memberId]);
    expect((await remove(writer, id)).status).toBe(200);
    expect((await rows())[0]!.endedAt).not.toBeNull();
  });

  it("an Owner's: not for an Admin", async () => {
    const { id } = (await madeBy(await own(owner)))[0]!;
    expect((await patch(admin, id, { paused: true })).status).toBe(403);
    expect((await remove(admin, id)).status).toBe(403);
    expect((await patch(owner, id, { name: "Claude Code" })).status).toBe(200);
  });

  it("while previewing a role nothing is changed, and only the member's own can be ended", async () => {
    const [other] = await madeBy(await forMembers(owner, [writer]));
    const [mine] = await madeBy(await own(owner));
    await fx.preview(owner, "admin");
    expect((await patch(owner, mine!.id, { paused: true })).status).toBe(403);
    expect((await patch(owner, other!.id, { paused: true })).status).toBe(403);
    expect((await remove(owner, other!.id)).status).toBe(404);
    expect((await forMembers(owner, [writer])).status).toBe(403);
    expect((await remove(owner, mine!.id)).status).toBe(200);
  });
});

describe("the address of a connection", () => {
  const RETURN = "http://127.0.0.1:40123/cb";
  const call = (code: string, access?: string) =>
    new Request(`${WEB_APP_URL}/mcp/${code}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(access ? { authorization: `Bearer ${access}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
  const at = (code: string, access?: string) => mcp(call(code, access), params({ code }));

  /** What a client does after its first 401: it registers, sends the member to the sign-in and gets access. */
  async function signIn(who: SignedIn, code: string, scopes = ["read", "write"]) {
    const { client_id } = (await (
      await register(
        new Request(`${WEB_APP_URL}/oauth/register`, {
          method: "POST",
          body: JSON.stringify({ client_name: "Test Tool", redirect_uris: ["http://127.0.0.1/cb"] }),
        }),
      )
    ).json()) as { client_id: string };
    const resource = `${WEB_APP_URL}/mcp/${code}`;
    const query = new URLSearchParams({
      response_type: "code",
      client_id,
      redirect_uri: RETURN,
      // The pair from RFC 7636, appendix B.
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
      scope: scopes.join(" "),
      resource,
    });
    const answer = await consent(
      send("/api/oauth/consent", who, "POST", { query: query.toString(), allow: true, scopes }),
    );
    if (answer.status !== 200) return { status: answer.status, access: null };
    const { location } = (await answer.json()) as { location: string };
    const res = await token(
      new Request(`${WEB_APP_URL}/oauth/token`, {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id,
          redirect_uri: RETURN,
          code: new URL(location).searchParams.get("code")!,
          code_verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
          resource,
        }),
      }),
    );
    return { status: res.status, access: ((await res.json()) as { access_token: string }).access_token };
  }

  it("leads from the first 401 to its own sign-in, and says nothing about which codes exist", async () => {
    const [made] = await madeBy(await forMembers(admin, [writer]));
    const unknown = "abcdefghjkmnpqrs";
    for (const code of [made!.code, unknown]) {
      const res = await at(code);
      expect(res.status).toBe(401);
      const address = `${WEB_APP_URL}/.well-known/oauth-protected-resource/mcp/${code}`;
      expect(res.headers.get("www-authenticate")).toContain(`resource_metadata="${address}"`);
      const document = await metadata(new Request(address), params({ code }));
      expect(((await document.json()) as { resource: string }).resource).toBe(`${WEB_APP_URL}/mcp/${code}`);
    }
    for (const code of ["short", "ABCDEFGHJKMNPQRS", "../../api/v1/me1"]) {
      expect((await at(code)).status, code).toBe(404);
      expect((await metadata(new Request(WEB_APP_URL), params({ code }))).status, code).toBe(404);
    }
  });

  it("works for its own member at its own address, and for nobody else", async () => {
    const [forWriter, forEditor] = await madeBy(await forMembers(admin, [writer, editor]));
    expect((await signIn(editor, forWriter!.code)).status).toBe(403);
    const { access } = await signIn(writer, forWriter!.code);
    expect((await at(forWriter!.code, access!)).status).toBe(200);
    expect((await at(forEditor!.code, access!)).status).toBe(401);
    expect((await mcpWithoutCode(call("", access!))).status).toBe(401);

    expect((await patch(admin, forWriter!.id, { paused: true })).status).toBe(200);
    const paused = await at(forWriter!.code, access!);
    expect([paused.status, await paused.text()]).toEqual([403, expect.stringContaining("connection_paused")]);
    expect((await patch(admin, forWriter!.id, { paused: false })).status).toBe(200);
    expect((await at(forWriter!.code, access!)).status).toBe(200);
    expect((await remove(admin, forWriter!.id)).status).toBe(200);
    expect((await at(forWriter!.code, access!)).status).toBe(401);
  });
});
