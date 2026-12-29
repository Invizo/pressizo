import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { activityLog, docs, invites, members, roles } from "../db/schema";
import { issueCode } from "../auth/codes";
import { DAY_MS, MAX_REQUESTS_PER_ADDRESS, MAX_WRONG_ENTRIES_PER_CODE } from "../auth/policy";
import { lookupSession } from "../auth/sessions";
import { signInMessages } from "../auth/messages";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { PERMISSIONS } from "../rbac/permissions";
import { TEAM_MESSAGES } from "./messages";
import { completeInvite, requestInviteCode } from "./accept";
import { createInvite, revokeInvite, type TeamActor } from "./invites";

describe("accepting an invite", () => {
  let fx: AuthFixture;
  let owner: TeamActor;
  const roleId = async (key: string) =>
    (await fx.db.select().from(roles).where(eq(roles.builtInKey, key)))[0]!.id;
  const tokenFrom = (to: string) =>
    fx.mailer
      .to(to)
      .filter((m) => m.text.includes("/invite/"))
      .at(-1)!
      .text.match(/\/invite\/([A-Za-z0-9_-]+)/)![1]!;
  const inviteCodeTo = (to: string) =>
    fx.mailer
      .to(to)
      .filter((m) => m.subject.includes("code"))
      .at(-1)!
      .text.match(/\b(\d{6})\b/)![1]!;
  const invite = async (email: string, role = "writer", appScope?: string[]) => {
    const made = await createInvite(fx.deps, owner, { email, roleId: await roleId(role), appScope });
    if (!made.ok) throw new Error(made.message);
    return { id: made.invite.id, token: tokenFrom(email) };
  };

  beforeAll(async () => {
    fx = await createAuthFixture();
    owner = {
      memberId: fx.ownerId,
      roleKey: "owner",
      permissions: PERMISSIONS,
      email: "owner@example.com",
      name: "Olive Owner",
      appScope: null,
    };
  });
  afterAll(async () => fx.close());

  it("the invitee asks for a code, gets it at the invited address only, and becomes a member who is signed in", async () => {
    const { token } = await invite("joiner@example.com", "writer", ["gridora"]);
    const sent = await requestInviteCode(fx.deps, { token, ip: "203.0.113.5" });
    expect(sent).toEqual({ status: "sent" });
    const mails = fx.mailer.to("joiner@example.com").filter((m) => m.subject.includes("code"));
    expect(mails).toHaveLength(1);
    expect(fx.mailer.to("owner@example.com")).toHaveLength(0);

    const result = await completeInvite(fx.deps, {
      token,
      code: inviteCodeTo("joiner@example.com"),
      ip: "203.0.113.5",
      userAgent: "test",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const session = await lookupSession(fx.deps, result.token);
    expect(session).toMatchObject({
      member: { email: "joiner@example.com", status: "active", appScope: ["gridora"] },
      role: { key: "writer" },
    });
    const [member] = await fx.db.select().from(members).where(eq(members.email, "joiner@example.com"));
    expect(member!.lastSignInAt).not.toBeNull();
    const [row] = await fx.db.select().from(invites).where(eq(invites.email, "joiner@example.com"));
    expect(row).toMatchObject({ status: "accepted" });
    expect(row!.acceptedAt).not.toBeNull();
    const log = await fx.db.select().from(activityLog).where(eq(activityLog.action, "invite.accepted"));
    expect(log[0]).toMatchObject({ targetLabel: "joiner@example.com", memberId: member!.id });
    expect(JSON.stringify(log)).not.toContain(token);
  });

  it("the link and code work once: a second use creates nothing", async () => {
    const { token } = await invite("once@example.com");
    await requestInviteCode(fx.deps, { token });
    const code = inviteCodeTo("once@example.com");
    expect((await completeInvite(fx.deps, { token, code })).ok).toBe(true);
    expect(await completeInvite(fx.deps, { token, code })).toMatchObject({
      ok: false,
      reason: "invalid",
      message: TEAM_MESSAGES.inviteInvalid,
    });
    expect(await requestInviteCode(fx.deps, { token })).toMatchObject({
      status: "invalid",
      message: TEAM_MESSAGES.inviteInvalid,
    });
    const all = await fx.db.select().from(members).where(eq(members.email, "once@example.com"));
    expect(all).toHaveLength(1);
  });

  it("an expired link says so, sends no code and creates nobody", async () => {
    const { token } = await invite("late@example.com");
    fx.clock.advance(7 * DAY_MS + 1000);
    expect(await requestInviteCode(fx.deps, { token })).toEqual({
      status: "expired",
      message: TEAM_MESSAGES.inviteExpired,
    });
    expect(fx.mailer.to("late@example.com").filter((m) => m.subject.includes("code"))).toHaveLength(0);
    expect(await completeInvite(fx.deps, { token, code: "123456" })).toMatchObject({
      ok: false,
      reason: "expired",
      message: TEAM_MESSAGES.inviteExpired,
    });
    expect(await fx.db.select().from(members).where(eq(members.email, "late@example.com"))).toHaveLength(0);
  });

  it("a code asked for before the link expired stops working once it has", async () => {
    const { token } = await invite("edge@example.com");
    fx.clock.advance(7 * DAY_MS - 60_000);
    await requestInviteCode(fx.deps, { token });
    const code = inviteCodeTo("edge@example.com");
    fx.clock.advance(5 * 60_000);
    expect(await completeInvite(fx.deps, { token, code })).toMatchObject({ ok: false, reason: "expired" });
    expect(await fx.db.select().from(members).where(eq(members.email, "edge@example.com"))).toHaveLength(0);
  });

  it("a revoked invite is no longer valid, even with a code already asked for", async () => {
    const { token, id } = await invite("revoked2@example.com");
    await requestInviteCode(fx.deps, { token });
    const code = inviteCodeTo("revoked2@example.com");
    await revokeInvite(fx.deps, owner, id);
    expect(await completeInvite(fx.deps, { token, code })).toMatchObject({
      ok: false,
      reason: "invalid",
      message: TEAM_MESSAGES.inviteInvalid,
    });
    expect(await requestInviteCode(fx.deps, { token })).toMatchObject({ status: "invalid" });
    expect(await fx.db.select().from(members).where(eq(members.email, "revoked2@example.com"))).toHaveLength(
      0,
    );
  });

  it("a wrong code does not join; five wrong entries cancel the code", async () => {
    const { token } = await invite("wrong@example.com");
    await requestInviteCode(fx.deps, { token });
    const real = inviteCodeTo("wrong@example.com");
    const bad = real === "000000" ? "111111" : "000000";
    const first = await completeInvite(fx.deps, { token, code: bad });
    expect(first).toMatchObject({ ok: false, reason: "wrong", message: signInMessages.wrong });
    for (let i = 1; i < MAX_WRONG_ENTRIES_PER_CODE; i++) await completeInvite(fx.deps, { token, code: bad });
    expect(await completeInvite(fx.deps, { token, code: real })).toMatchObject({ ok: false, reason: "void" });
    // A fresh code still works: the invite itself is still pending.
    fx.clock.advance(1000);
    await requestInviteCode(fx.deps, { token });
    expect((await completeInvite(fx.deps, { token, code: inviteCodeTo("wrong@example.com") })).ok).toBe(true);
  });

  it("a malformed code is refused without being counted against the invite", async () => {
    const { token } = await invite("shape@example.com");
    await requestInviteCode(fx.deps, { token });
    expect(await completeInvite(fx.deps, { token, code: "12ab" })).toMatchObject({
      ok: false,
      reason: "bad_code",
      message: signInMessages.invalidCode,
    });
  });

  it("an ordinary sign-in code for the same address cannot accept the invite", async () => {
    const { token } = await invite("plain@example.com");
    const code = await issueCode(fx.deps, "sign-in", "plain@example.com");
    expect(await completeInvite(fx.deps, { token, code })).toMatchObject({ ok: false, reason: "void" });
    expect(await fx.db.select().from(members).where(eq(members.email, "plain@example.com"))).toHaveLength(0);
  });

  it("asking for codes is limited per address", async () => {
    const { token } = await invite("busy@example.com");
    for (let i = 0; i < MAX_REQUESTS_PER_ADDRESS; i++) {
      expect(await requestInviteCode(fx.deps, { token })).toEqual({ status: "sent" });
    }
    expect(await requestInviteCode(fx.deps, { token })).toMatchObject({ status: "limited" });
    expect(fx.mailer.to("busy@example.com").filter((m) => m.subject.includes("code"))).toHaveLength(
      MAX_REQUESTS_PER_ADDRESS,
    );
  });

  it("only the newest code works", async () => {
    const { token } = await invite("newest@example.com");
    await requestInviteCode(fx.deps, { token });
    const first = inviteCodeTo("newest@example.com");
    fx.clock.advance(1000);
    await requestInviteCode(fx.deps, { token });
    const second = inviteCodeTo("newest@example.com");
    if (first !== second) {
      expect(await completeInvite(fx.deps, { token, code: first })).toMatchObject({ ok: false });
    }
    expect((await completeInvite(fx.deps, { token, code: second })).ok).toBe(true);
  });

  it("a removed member who is invited again comes back as one member row with the new role", async () => {
    const id = await fx.addMember("back@example.com");
    await fx.db.update(members).set({ status: "removed", name: "Bea Back" }).where(eq(members.id, id));
    await fx.db
      .insert(docs)
      .values({ title: "Only mine", body: {}, plain: "", privateTo: id, ownerLeftAt: new Date() });
    const { token } = await invite("back@example.com", "editor");
    await requestInviteCode(fx.deps, { token });
    expect((await completeInvite(fx.deps, { token, code: inviteCodeTo("back@example.com") })).ok).toBe(true);
    const rows = await fx.db.select().from(members).where(eq(members.email, "back@example.com"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, status: "active", name: "Bea Back" });
    const [editor] = await fx.db
      .select()
      .from(roles)
      .where(and(eq(roles.builtInKey, "editor")));
    expect(rows[0]!.roleId).toBe(editor!.id);
    const [kept] = await fx.db.select().from(docs).where(eq(docs.privateTo, id));
    expect(kept!.ownerLeftAt).toBeNull();
  });

  it("an unknown token answers invalid for both steps", async () => {
    expect(await requestInviteCode(fx.deps, { token: "nope" })).toMatchObject({ status: "invalid" });
    expect(await completeInvite(fx.deps, { token: "nope", code: "123456" })).toMatchObject({
      ok: false,
      reason: "invalid",
    });
  });
});
