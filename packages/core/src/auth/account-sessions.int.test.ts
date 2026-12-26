import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { SESSION_COOKIE } from "./cookie";
import { csrfTokenFor } from "./csrf";
import { handleRevokeOtherSessions, handleRevokeSession } from "./http";
import { createSession, listActiveSessions, lookupSession } from "./sessions";

describe("your sessions", () => {
  let fx: AuthFixture | undefined;
  beforeEach(async () => {
    await fx?.close();
    fx = await createAuthFixture();
  });
  afterAll(async () => fx?.close());

  async function asSession(token: string, path: string, body: unknown = {}) {
    const found = await lookupSession(fx!.deps, token);
    return new Request(`${fx!.deps.appUrl}${path}`, {
      method: "POST",
      headers: {
        origin: fx!.deps.appUrl,
        cookie: `${SESSION_COOKIE}=${token}`,
        "x-csrf-token": csrfTokenFor(found!.session.csrfSecret),
      },
      body: JSON.stringify(body),
    });
  }

  it("lists only the member's own working sessions", async () => {
    const mine = await createSession(fx!.deps, { memberId: fx!.ownerId, userAgent: "Firefox/133.0 Windows" });
    await createSession(fx!.deps, { memberId: fx!.ownerId });
    const other = await fx!.addMember("other@example.com");
    await createSession(fx!.deps, { memberId: other });
    const list = await listActiveSessions(fx!.deps, fx!.ownerId);
    expect(list).toHaveLength(2);
    expect(list.some((s) => s.id === mine.session.id)).toBe(true);
  });

  it("signing out one other session ends only that one", async () => {
    const here = await createSession(fx!.deps, { memberId: fx!.ownerId });
    const there = await createSession(fx!.deps, { memberId: fx!.ownerId });
    const res = await handleRevokeSession(
      fx!.deps,
      await asSession(here.token, "/api/account/sessions/revoke", { sessionId: there.session.id }),
    );
    expect(res.status).toBe(200);
    expect(await lookupSession(fx!.deps, there.token)).toBeNull();
    expect(await lookupSession(fx!.deps, here.token)).not.toBeNull();
  });

  it("cannot end another member's session, and says it is not found", async () => {
    const here = await createSession(fx!.deps, { memberId: fx!.ownerId });
    const otherId = await fx!.addMember("other@example.com");
    const theirs = await createSession(fx!.deps, { memberId: otherId });
    const res = await handleRevokeSession(
      fx!.deps,
      await asSession(here.token, "/api/account/sessions/revoke", { sessionId: theirs.session.id }),
    );
    expect(res.status).toBe(404);
    expect(await lookupSession(fx!.deps, theirs.token)).not.toBeNull();
  });

  it("sign out of all other sessions keeps this one and stops every other at once", async () => {
    const here = await createSession(fx!.deps, { memberId: fx!.ownerId });
    const a = await createSession(fx!.deps, { memberId: fx!.ownerId });
    const b = await createSession(fx!.deps, { memberId: fx!.ownerId });
    const res = await handleRevokeOtherSessions(
      fx!.deps,
      await asSession(here.token, "/api/account/sessions/revoke-others"),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { revoked: number }).revoked).toBe(2);
    expect(await lookupSession(fx!.deps, a.token)).toBeNull();
    expect(await lookupSession(fx!.deps, b.token)).toBeNull();
    expect(await lookupSession(fx!.deps, here.token)).not.toBeNull();
  });

  it("refuses forged requests: wrong origin and missing CSRF token", async () => {
    const here = await createSession(fx!.deps, { memberId: fx!.ownerId });
    const there = await createSession(fx!.deps, { memberId: fx!.ownerId });
    const forged = new Request(`${fx!.deps.appUrl}/api/account/sessions/revoke-others`, {
      method: "POST",
      headers: { origin: "https://evil.example.net", cookie: `${SESSION_COOKIE}=${here.token}` },
    });
    expect((await handleRevokeOtherSessions(fx!.deps, forged)).status).toBe(403);
    const noToken = new Request(`${fx!.deps.appUrl}/api/account/sessions/revoke-others`, {
      method: "POST",
      headers: { origin: fx!.deps.appUrl, cookie: `${SESSION_COOKIE}=${here.token}` },
    });
    expect((await handleRevokeOtherSessions(fx!.deps, noToken)).status).toBe(403);
    expect(await lookupSession(fx!.deps, there.token)).not.toBeNull();
  });

  it("records each sign-out in the activity log with the session, not a token", async () => {
    const here = await createSession(fx!.deps, { memberId: fx!.ownerId });
    const there = await createSession(fx!.deps, { memberId: fx!.ownerId });
    await handleRevokeSession(
      fx!.deps,
      await asSession(here.token, "/api/account/sessions/revoke", { sessionId: there.session.id }),
    );
    const rows = await fx!.temp
      .sql`select action, target_id, details from activity_log where action = 'signin.session_revoked'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.target_id).toBe(there.session.id);
    expect(JSON.stringify(rows)).not.toContain(there.token);
  });
});
