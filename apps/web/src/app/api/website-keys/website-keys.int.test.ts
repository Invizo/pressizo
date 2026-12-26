import { activityLog, apps, websiteKeys } from "@studio/core/db/schema";
import { createAccessToken } from "@studio/core/tools/tokens";
import { setToolSettings } from "@studio/core/tools/access";
import { TEST_SECRET } from "@studio/core/testing/auth-fixture";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWebFixture, WEB_APP_URL, type SignedIn, type WebFixture } from "../../../testing/web-fixture";

let fx: WebFixture;
let owner: SignedIn;
beforeAll(async () => {
  fx = await createWebFixture({ TRUST_PROXY: "1" });
  owner = await fx.signIn("owner");
  await fx.auth.db.insert(apps).values({ slug: "shop", name: "Shop" });
});
afterAll(() => fx.close());

const send = (path: string, who: SignedIn | null, method: string, body?: unknown) =>
  fx.request(path, who, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
  });
const changes = async () =>
  (await fx.auth.db.select().from(activityLog)).filter((r) => r.action.startsWith("website.")).length;
const good = { name: "Shop website", app: "shop", perMinute: 120, days: 90 };
const make = async (who: SignedIn | null, body: unknown = good) =>
  (await import("./route")).POST(send("/api/website-keys", who, "POST", body));
const list = async (who: SignedIn | null) =>
  (await import("./route")).GET(send("/api/website-keys", who, "GET"));
const end = async (who: SignedIn | null, id: string) =>
  (await import("./[id]/route")).DELETE(send(`/api/website-keys/${id}`, who, "DELETE"), {
    params: Promise.resolve({ id }),
  });
const pause = async (who: SignedIn | null, paused: unknown) =>
  (await import("./pause/route")).PUT(send("/api/website-keys/pause", who, "PUT", { paused }));
const posts = async (token: string) =>
  (await import("../content/v1/[app]/posts/route")).GET(
    new Request(`${WEB_APP_URL}/api/content/v1/shop/posts`, {
      headers: { authorization: `Bearer ${token}`, "x-forwarded-for": "203.0.113.9" },
    }),
    { params: Promise.resolve({ app: "shop" }) },
  );

describe("the addresses for website keys", () => {
  it("answer 403 to everyone but an Owner, and change nothing", async () => {
    const { id } = (await (await make(owner)).json()) as { id: string };
    const before = await changes();
    for (const role of ["admin", "editor", "writer", "viewer"] as const) {
      const who = await fx.signIn(role);
      const answers = [await make(who), await list(who), await end(who, id), await pause(who, true)];
      expect([role, ...answers.map((a) => a.status)]).toEqual([role, 403, 403, 403, 403]);
      expect(await answers[1]!.text()).not.toContain("Shop website");
    }
    expect((await make(null)).status).toBe(401);
    expect(await fx.auth.db.$count(websiteKeys)).toBe(1);
    expect(await changes()).toBe(before);
    expect((await end(owner, id)).status).toBe(200);
  });

  it("make a key that works, pause, resume and end it", async () => {
    const made = await make(owner);
    expect(made.status).toBe(201);
    expect(made.headers.get("cache-control")).toContain("no-store");
    const { id, key } = (await made.json()) as { id: string; key: string };
    expect((await posts(key)).status).toBe(200);
    expect(await (await list(owner)).text()).not.toContain(key.slice(8, 40));
    expect((await pause(owner, "yes")).status).toBe(400);
    expect((await pause(owner, true)).status).toBe(200);
    expect((await posts(key)).status).toBe(503);
    expect((await pause(owner, false)).status).toBe(200);
    expect((await posts(key)).status).toBe(200);
    expect((await end(owner, id)).status).toBe(200);
    expect((await end(owner, id)).status).toBe(404);
    expect((await posts(key)).status).toBe(401);
  });

  it("name the field that is wrong", async () => {
    const wrong = await make(owner, { ...good, name: "" });
    expect([wrong.status, ((await wrong.json()) as { field: string }).field]).toEqual([400, "name"]);
  });
});

describe("one door for each kind of key", () => {
  it("refuses a website key at the members' API and at MCP, and a member's token here", async () => {
    const { key } = (await (await make(owner)).json()) as { key: string };
    const actor = { memberId: owner.memberId, email: "owner@example.com", name: "O", ip: null };
    await setToolSettings(fx.auth.db, actor, { access: "everyone", readOnly: false, publishing: false });
    const token = await createAccessToken(
      { db: fx.auth.db, secret: TEST_SECRET },
      { ...actor, appScope: null },
      { name: "T", scopes: ["read"], days: 30, apps: null },
    );
    if (!token.ok) throw new Error(token.message);
    const at = (path: string, bearer: string, init: RequestInit = {}) =>
      new Request(`${WEB_APP_URL}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
      });
    const v1 = await import("../v1/[[...path]]/route");
    const studio = (bearer: string) =>
      v1.GET(at("/api/v1/accounts", bearer), { params: Promise.resolve({ path: ["accounts"] }) } as never);
    expect((await studio(token.token)).status).toBe(200);
    expect((await studio(key)).status).toBe(401);
    const mcp = await import("../../mcp/route");
    const call = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    expect((await mcp.POST(at("/mcp", key, { method: "POST", body: JSON.stringify(call) }))).status).toBe(
      401,
    );
    expect((await posts(token.token)).status).toBe(401);
    expect((await posts(key)).status).toBe(200);
  });
});
