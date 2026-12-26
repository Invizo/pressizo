import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { accounts, members, roles, sessions, verifications } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { removeMember } from "../team/members";
import { PERMISSIONS } from "../rbac/permissions";
import { authFor, MEMBER_NO_ACCESS } from "./better-auth";
import { issueCode, takeCode } from "./codes";
import { SESSION_COOKIE } from "./cookie";
import { csrfTokenFor } from "./csrf";
import { MAIL_SUBJECT_PASSWORD_CHANGED, profileMessages, signInMessages } from "./messages";
import { hasPassword, resetPassword, savePassword } from "./passwords";
import { LOCKOUT_MS } from "./policy";
import { handleRequestPasswordCode, handleSetPassword } from "./profile";
import { createSession, lookupSession } from "./sessions";
import { requestCode, signInWithPassword, verifyCode } from "./signin";

const OWNER = "owner@example.com";
const PASSWORD = "seven quiet green boats";
const OTHER = "nine loud yellow trains";

describe("passwords", () => {
  let fx: AuthFixture;
  beforeEach(async () => {
    await fx?.close();
    fx = await createAuthFixture();
  });
  afterAll(async () => fx.close());

  const settle = async <T>(work: Promise<{ result: T; settled: Promise<void> }>): Promise<T> => {
    const { result, settled } = await work;
    await settled;
    return result;
  };
  const signIn = (password: string, email = OWNER) =>
    settle(signInWithPassword(fx.deps, { email, password, ip: "203.0.113.7", userAgent: "vitest" }));
  const give = async (password = PASSWORD, id = fx.ownerId, email = OWNER) =>
    (await savePassword(fx.deps, { id, email, name: "" }, password, { ip: null })).settled;

  it("signs in with the right password; the database holds neither it nor the session token", async () => {
    await give();
    const result = await signIn(PASSWORD);
    if (!result.ok) throw new Error(result.message);
    expect(await lookupSession(fx.deps, result.token)).toMatchObject({ member: { email: OWNER } });
    const [session] = await fx.db.select().from(sessions);
    expect(session).toMatchObject({ ip: "203.0.113.7", userAgent: "vitest" });
    expect(session!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(await fx.db.select().from(accounts))).not.toContain(PASSWORD);
  });

  it("says the same for a wrong password, a member without one and a stranger", async () => {
    await give();
    await fx.addMember("codes@example.com");
    const answers = [
      await signIn(OTHER),
      await signIn(OTHER, "codes@example.com"),
      await signIn(OTHER, "nobody@example.com"),
      await signIn("", OWNER),
      await signIn("x".repeat(400), OWNER),
    ];
    for (const answer of answers) {
      expect(answer).toEqual({ ok: false, reason: "wrong", message: signInMessages.wrongPassword });
    }
    expect(await fx.db.select().from(sessions)).toHaveLength(0);
  });

  it("wrong passwords and wrong codes share one lockout, which also stops the right password", async () => {
    await give();
    await settle(requestCode(fx.deps, { email: OWNER }));
    const bad = fx.mailer.lastCode(OWNER) === "000000" ? "000001" : "000000";
    for (let i = 0; i < 4; i++) await settle(verifyCode(fx.deps, { email: OWNER, code: bad }));
    for (let i = 0; i < 5; i++) await signIn(OTHER);
    expect(await signIn(OTHER)).toMatchObject({ reason: "locked", minutesToWait: 15 });
    expect(await signIn(PASSWORD)).toMatchObject({ reason: "locked" });
    fx.clock.advance(LOCKOUT_MS + 1000);
    expect((await signIn(PASSWORD)).ok).toBe(true);
  });

  it("a suspended member hears why only with the right password, and gets no session", async () => {
    const id = await fx.addMember("paused@example.com", "suspended");
    await give(PASSWORD, id, "paused@example.com");
    expect(await signIn(OTHER, "paused@example.com")).toMatchObject({ reason: "wrong" });
    expect(await signIn(PASSWORD, "paused@example.com")).toMatchObject({ reason: "no_access" });
    expect(await fx.db.select().from(sessions)).toHaveLength(0);
  });

  it("no way of making a session works for someone who is not active", async () => {
    const id = await fx.addMember("paused@example.com", "suspended");
    await expect(createSession(fx.deps, { memberId: id })).rejects.toMatchObject({
      body: { code: MEMBER_NO_ACCESS },
    });
  });

  it("removing a member takes their password away", async () => {
    const id = await fx.addMember("gone@example.com");
    await give(PASSWORD, id, "gone@example.com");
    const [owner] = await fx.db.select().from(members).where(eq(members.id, fx.ownerId));
    const actor = { memberId: owner!.id, roleKey: "owner", permissions: PERMISSIONS, email: OWNER, name: "" };
    expect((await removeMember(fx.deps, actor, id)).ok).toBe(true);
    expect(await hasPassword(fx.db, id)).toBe(false);
  });

  describe("forgot password", () => {
    const reset = (code: string, password = OTHER, email = OWNER) =>
      settle(resetPassword(fx.deps, { email, code, password }));
    const ask = (email = OWNER) => settle(requestCode(fx.deps, { email, purpose: "forget-password" }));

    it("the emailed code sets a new password once, ends every session and tells the member", async () => {
      await give();
      await signIn(PASSWORD);
      await ask();
      const code = fx.mailer.lastCode(OWNER);
      expect(await reset(code)).toEqual({ ok: true });
      expect((await fx.db.select().from(sessions)).every((s) => s.revokedAt !== null)).toBe(true);
      expect(await signIn(PASSWORD)).toMatchObject({ reason: "wrong" });
      expect((await signIn(OTHER)).ok).toBe(true);
      expect(fx.mailer.to(OWNER).at(-1)!.subject).toBe(MAIL_SUBJECT_PASSWORD_CHANGED);
      expect(await reset(code, PASSWORD)).toMatchObject({ ok: false });
    });

    it("a sign-in code cannot set a password and a reset code cannot sign in", async () => {
      await settle(requestCode(fx.deps, { email: OWNER }));
      expect(await reset(fx.mailer.lastCode(OWNER))).toMatchObject({ ok: false, reason: "void" });
      fx.clock.advance(1000);
      await fx.db.delete(verifications);
      await ask();
      expect(
        await settle(verifyCode(fx.deps, { email: OWNER, code: fx.mailer.lastCode(OWNER) })),
      ).toMatchObject({
        ok: false,
      });
    });

    it("a password that is too short does not use the code up", async () => {
      await ask();
      const code = fx.mailer.lastCode(OWNER);
      expect(await reset(code, "short")).toMatchObject({ ok: false, reason: "invalid" });
      expect(await reset(code)).toEqual({ ok: true });
    });

    it("answers a stranger like a member and mails them nothing", async () => {
      expect(await ask("nobody@example.com")).toEqual(await ask());
      expect(fx.mailer.to("nobody@example.com")).toHaveLength(0);
      expect(await reset("123456", OTHER, "nobody@example.com")).toMatchObject({
        ok: false,
        reason: "wrong",
      });
    });
  });

  describe("in Settings", () => {
    const call = async (handler: typeof handleSetPassword, token: string, body: unknown) => {
      const found = (await lookupSession(fx.deps, token))!;
      const response = await handler(
        fx.deps,
        new Request(`${fx.deps.appUrl}/api/account/password`, {
          method: "POST",
          headers: {
            origin: fx.deps.appUrl,
            cookie: `${SESSION_COOKIE}=${token}`,
            "x-csrf-token": csrfTokenFor(found.session.csrfSecret),
          },
          body: JSON.stringify(body),
        }),
      );
      await new Promise((resolve) => setImmediate(resolve));
      return { status: response.status, data: (await response.json()) as { message?: string } };
    };
    const session = async () => (await createSession(fx.deps, { memberId: fx.ownerId })).token;

    it("a first password takes a code from the inbox, not only an open browser", async () => {
      const token = await session();
      expect((await call(handleSetPassword, token, { password: PASSWORD })).status).toBe(400);
      expect(await hasPassword(fx.db, fx.ownerId)).toBe(false);
      expect((await call(handleRequestPasswordCode, token, {})).status).toBe(200);
      const code = fx.mailer.lastCode(OWNER);
      expect((await call(handleSetPassword, token, { code, password: PASSWORD })).status).toBe(200);
      expect((await signIn(PASSWORD)).ok).toBe(true);
    });

    it("a change takes the present password, keeps this browser and signs the others out", async () => {
      await give();
      const [here, there] = [await session(), await session()];
      const wrong = await call(handleSetPassword, here, { current: OTHER, password: OTHER });
      expect(wrong).toMatchObject({ status: 400, data: { message: profileMessages.passwordWrong } });
      expect((await call(handleSetPassword, here, { current: PASSWORD, password: OTHER })).status).toBe(200);
      expect(await lookupSession(fx.deps, here)).not.toBeNull();
      expect(await lookupSession(fx.deps, there)).toBeNull();
    });

    it("guessing the present password stops after ten tries", async () => {
      await give();
      const token = await session();
      for (let i = 0; i < 10; i++) await call(handleSetPassword, token, { current: OTHER, password: OTHER });
      expect((await call(handleSetPassword, token, { current: PASSWORD, password: OTHER })).status).toBe(429);
    });

    it("nothing changes in a role preview", async () => {
      await give();
      const token = await session();
      const [viewer] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "viewer"));
      await fx.db.update(sessions).set({ previewRoleId: viewer!.id });
      expect((await call(handleSetPassword, token, { current: PASSWORD, password: OTHER })).status).toBe(403);
    });
  });
});

describe("emailed codes", () => {
  let fx: AuthFixture;
  beforeEach(async () => {
    await fx?.close();
    fx = await createAuthFixture();
  });
  afterAll(async () => fx.close());

  it("are kept under the name voidCodes() and takeCode() look for", async () => {
    for (const purpose of ["sign-in", "email-verification", "forget-password"] as const) {
      await issueCode(fx.deps, purpose, OWNER);
      const [row] = await fx.db
        .select()
        .from(verifications)
        .where(eq(verifications.identifier, `${purpose}-otp-${OWNER}`));
      expect(row?.value).toMatch(/^[0-9a-f]{64}:0$/);
    }
  });

  it("work once, even when entered many times at the same moment", async () => {
    const code = await issueCode(fx.deps, "email-verification", "new@example.com");
    const results = await Promise.all(
      Array.from({ length: 6 }, () => takeCode(fx.deps, "email-verification", "new@example.com", code)),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it("the Better Auth instance is made once per database", () => {
    expect(authFor(fx.deps)).toBe(authFor({ ...fx.deps }));
  });
});
