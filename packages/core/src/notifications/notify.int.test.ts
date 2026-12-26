import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { createSession, lookupSession } from "../auth/sessions";
import { IDLE_SESSION_MS } from "../auth/policy";
import { handleListNotices } from "./http";
import { listNotices, markRead, notify, notifyLatest, unreadCount } from "./notify";

let fx: AuthFixture;
let a = "";
let b = "";
beforeAll(async () => {
  fx = await createAuthFixture();
  a = await fx.addMember("a@example.com");
  b = await fx.addMember("b@example.com");
});
afterAll(() => fx.close());

describe("in-app notices", () => {
  it("lists the member's own notices newest first with an unread count", async () => {
    await notify(fx.deps.db, { memberId: a, kind: "x", message: "First" });
    await notify(fx.deps.db, { memberId: a, kind: "x", message: "Second", link: "/posts/1" });
    await notify(fx.deps.db, { memberId: b, kind: "x", message: "Not yours" });
    const list = await listNotices(fx.deps.db, a);
    expect(list.map((n) => n.message)).toEqual(["Second", "First"]);
    expect(await unreadCount(fx.deps.db, a)).toBe(2);
  });
  it("marks read only for the owner", async () => {
    const [first] = await listNotices(fx.deps.db, a);
    await markRead(fx.deps.db, b, first!.id);
    expect(await unreadCount(fx.deps.db, a)).toBe(2);
    await markRead(fx.deps.db, a, first!.id);
    expect(await unreadCount(fx.deps.db, a)).toBe(1);
    await markRead(fx.deps.db, a);
    expect(await unreadCount(fx.deps.db, a)).toBe(0);
    expect(await unreadCount(fx.deps.db, b)).toBe(1);
  });

  it("a newer notice about the same thing takes the place of the unread one, and leaves a read one", async () => {
    const c = await fx.addMember("c@example.com");
    const about = { memberId: c, kind: "social.published", link: "/compose?post=1" };
    await notifyLatest(fx.deps.db, { ...about, message: "Published to X" });
    await notifyLatest(fx.deps.db, { ...about, message: "Published to X, LinkedIn" });
    await notifyLatest(fx.deps.db, { ...about, link: "/compose?post=2", message: "Another post" });
    const messages = async () => (await listNotices(fx.deps.db, c)).map((n) => n.message);
    expect(await messages()).toEqual(["Another post", "Published to X, LinkedIn"]);
    await markRead(fx.deps.db, c);
    await notifyLatest(fx.deps.db, { ...about, message: "Published to X, LinkedIn, Threads" });
    expect(await messages()).toEqual([
      "Published to X, LinkedIn, Threads",
      "Another post",
      "Published to X, LinkedIn",
    ]);
  });

  it("an open page that keeps asking for notices does not keep the session alive", async () => {
    const { token } = await createSession(fx.deps, { memberId: a });
    const ask = () =>
      handleListNotices(
        fx.deps,
        new Request(`${fx.deps.appUrl}/api/notifications`, {
          headers: { cookie: `studio_session=${token}` },
        }),
      );
    fx.clock.advance(IDLE_SESSION_MS - 60_000);
    expect((await ask()).status).toBe(200);
    fx.clock.advance(120_000);
    expect((await ask()).status).toBe(401);
    expect(await lookupSession(fx.deps, token)).toBeNull();
  });
});
