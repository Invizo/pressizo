import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startMockServer } from "./testing";
import { mockControl } from "./client";

let mock: Awaited<ReturnType<typeof startMockServer>>;
let control: ReturnType<typeof mockControl>;
beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
  control = mockControl(mock.url);
});
afterAll(() => mock.close());
beforeEach(() => control.reset());

async function connectBluesky() {
  const r = await fetch(`${mock.url}/bluesky/xrpc/com.atproto.server.createSession`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: "studio-mock.bsky.social", password: "x" }),
  });
  return (await r.json()) as { accessJwt: string; did: string };
}
const post = (token: string, did: string, text: string) =>
  fetch(`${mock.url}/bluesky/xrpc/com.atproto.repo.createRecord`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({
      repo: did,
      collection: "app.bsky.feed.post",
      record: { $type: "app.bsky.feed.post", text, createdAt: new Date().toISOString() },
    }),
  });

describe("control endpoint", () => {
  it("a test sets a 429 with Retry-After and observes it, then sees what was posted once it clears", async () => {
    const s = await connectBluesky();
    const fault = await control.fail({
      service: "bluesky",
      status: 429,
      retryAfterSeconds: 120,
      pathIncludes: "createRecord",
      times: 1,
    });
    expect(fault.id).toMatch(/^fault_/);
    const limited = await post(s.accessJwt, s.did, "first try");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("120");
    expect((await limited.json()) as unknown).toMatchObject({ error: "RateLimitExceeded" });
    expect(await control.posted({ service: "bluesky" })).toHaveLength(0);
    const log = await control.requests({ service: "bluesky" });
    expect(log.filter((r) => r.faultId === fault.id)).toHaveLength(1);
    const ok = await post(s.accessJwt, s.did, "second try");
    expect(ok.status).toBe(200);
    const posted = await control.posted({ service: "bluesky" });
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ text: "second try", network: "bluesky" });
  });

  it("lists, removes and clears faults; fails forever with times null", async () => {
    const a = await control.fail({ service: "x", status: 500, times: null });
    await control.fail({ service: "linkedin", status: 503 });
    expect((await control.faults()).map((f) => f.service).sort()).toEqual(["linkedin", "x"]);
    for (let i = 0; i < 3; i++) expect((await fetch(`${mock.url}/x/2/users/me`)).status).toBe(500);
    await control.clearFault(a.id);
    expect((await fetch(`${mock.url}/x/2/users/me`)).status).toBe(401);
    await control.clearFaults();
    expect(await control.faults()).toEqual([]);
  });

  it("expires tokens so the next call must refresh", async () => {
    const s = await connectBluesky();
    const r = await control.expireTokens("bluesky");
    expect(r.expired).toBeGreaterThan(0);
    const res = await fetch(`${mock.url}/bluesky/xrpc/app.bsky.actor.getProfile?actor=${s.did}`, {
      headers: { authorization: `Bearer ${s.accessJwt}` },
    });
    expect((await res.json()) as unknown).toMatchObject({ error: "ExpiredToken" });
  });

  it("never records credentials in the request log", async () => {
    const s = await connectBluesky();
    await post(s.accessJwt, s.did, "hello");
    const log = await control.requests({ service: "bluesky" });
    expect(JSON.stringify(log)).not.toContain(s.accessJwt);
    expect(log.find((r) => r.path.includes("createRecord"))!.headers.authorization).toBe("Bearer [redacted]");
  });

  it("reset forgets faults, posts, tokens and GitHub changes", async () => {
    const s = await connectBluesky();
    await post(s.accessJwt, s.did, "x");
    await control.fail({ service: "x", status: 500, times: null });
    await control.githubPush({ files: { "a.txt": "a" } });
    await control.reset();
    expect(await control.posted()).toEqual([]);
    expect(await control.faults()).toEqual([]);
    expect(Object.keys((await control.githubFiles()).files)).not.toContain("a.txt");
    expect(
      (
        await fetch(`${mock.url}/bluesky/xrpc/app.bsky.actor.getProfile?actor=x`, {
          headers: { authorization: `Bearer ${s.accessJwt}` },
        })
      ).status,
    ).toBe(400);
  });

  it("rejects bad input with a readable 400", async () => {
    const bad = (body: unknown) =>
      fetch(`${mock.url}/control/faults`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await bad({ service: "nope", status: 500 })).status).toBe(400);
    expect((await bad({ service: "x", status: 200 })).status).toBe(400);
    expect((await bad({ service: "x" })).status).toBe(400);
    const r = await bad({ service: "x", status: 500, times: -1 });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toContain("times");
  });

  it("does not apply faults to /control or /health", async () => {
    await control.fail({ service: "x", status: 500, times: null });
    expect((await fetch(`${mock.url}/health`)).status).toBe(200);
    expect((await fetch(`${mock.url}/control/faults`)).status).toBe(200);
  });

  it("injects GitHub failures too, for a 5xx during a save", async () => {
    await control.fail({ service: "github", status: 502, method: "POST", pathIncludes: "/git/commits" });
    const t = await fetch(`${mock.url}/github/app/installations/1001/access_tokens`, {
      method: "POST",
      headers: { authorization: `Bearer ${(await import("./testing")).fakeAppJwt()}` },
    });
    const { token } = (await t.json()) as { token: string };
    const res = await fetch(`${mock.url}/github/repos/example-org/example-store/git/commits`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(502);
  });
});
