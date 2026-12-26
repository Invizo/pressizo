import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, invites, members, notifications, roles, sessions } from "../db/schema";
import { PERMISSIONS } from "../rbac/permissions";
import { completeInvite, requestInviteCode } from "../team/accept";
import { createInvite, type TeamActor } from "../team/invites";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import {
  MAIL_SUBJECT_ASKS_TO_JOIN,
  MAIL_SUBJECT_REGISTER_CODE,
  MAIL_SUBJECT_REGISTERED_ALREADY,
  signInMessages,
} from "./messages";
import { DAY_MS, PASSWORD_MAX, PASSWORD_MIN } from "./policy";
import { confirmRegistration, register } from "./register";
import { lookupSession } from "./sessions";
import { requestCode, signInWithPassword } from "./signin";

const NEW = "nia@example.com";
const PASSWORD = "seven quiet green boats";

describe("creating an account", () => {
  let fx: AuthFixture;
  let owner: TeamActor;
  beforeEach(async () => {
    await fx?.close();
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

  const settle = async <T>(work: Promise<{ result: T; settled: Promise<void> }>): Promise<T> => {
    const { result, settled } = await work;
    await settled;
    return result;
  };
  const signUp = (email = NEW, password = PASSWORD, name = "Nia New") =>
    settle(register(fx.deps, { name, email, password, ip: "203.0.113.7" }));
  const confirm = (code: string, email = NEW, password = PASSWORD) =>
    settle(confirmRegistration(fx.deps, { email, password, code, ip: "203.0.113.7" }));
  const signIn = (email = NEW, password = PASSWORD) =>
    settle(signInWithPassword(fx.deps, { email, password, ip: "203.0.113.7" }));
  const row = async (email = NEW) => (await fx.db.select().from(members).where(eq(members.email, email)))[0];
  const invite = async (email: string, role = "writer", appScope?: string[]) => {
    const [found] = await fx.db.select().from(roles).where(eq(roles.builtInKey, role));
    const made = await createInvite(fx.deps, owner, { email, roleId: found!.id, appScope });
    if (!made.ok) throw new Error(made.message);
    return fx.mailer
      .to(email)
      .at(-1)!
      .text.match(/\/invite\/([A-Za-z0-9_-]+)/)![1]!;
  };

  it("a confirmed account waits: no role, no session, and whoever manages the team is told", async () => {
    expect(await signUp()).toEqual({ status: "sent" });
    expect(fx.mailer.to(NEW).map((m) => m.subject)).toEqual([MAIL_SUBJECT_REGISTER_CODE]);
    expect(await row()).toMatchObject({ status: "pending", emailVerified: false, roleId: null });

    await fx.addMember("viewer@example.com");
    expect(await confirm(fx.mailer.lastCode(NEW))).toEqual({ ok: true, state: "waiting" });
    expect(await row()).toMatchObject({
      status: "pending",
      emailVerified: true,
      roleId: null,
      name: "Nia New",
    });
    expect(await fx.db.select().from(sessions)).toHaveLength(0);

    expect(fx.mailer.to("owner@example.com").map((m) => m.subject)).toEqual([MAIL_SUBJECT_ASKS_TO_JOIN]);
    expect(fx.mailer.to("viewer@example.com")).toHaveLength(0);
    const notices = await fx.db.select().from(notifications);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ memberId: fx.ownerId, kind: "member.waiting", link: "/team" });
  });

  it("a stranger's name never reaches the email to the team", async () => {
    await signUp(NEW, PASSWORD, "Click https://evil.example.net now");
    await confirm(fx.mailer.lastCode(NEW));
    expect(JSON.stringify(fx.mailer.to("owner@example.com"))).not.toContain("evil");
  });

  it("someone waiting is told so with the right password, and gets no code to sign in", async () => {
    await signUp();
    await confirm(fx.mailer.lastCode(NEW));
    expect(await signIn()).toMatchObject({ ok: false, reason: "waiting", message: signInMessages.waiting });
    expect(await signIn(NEW, "not the right password")).toMatchObject({ ok: false, reason: "wrong" });
    await settle(requestCode(fx.deps, { email: NEW }));
    expect(fx.mailer.to(NEW).at(-1)!.text).toContain("waiting for approval");
    expect(fx.mailer.to(NEW).at(-1)!.text).not.toMatch(/\b\d{6}\b/);
    expect(await fx.db.select().from(sessions)).toHaveLength(0);
  });

  it("an address with an account gets the same answers; only its inbox learns of it", async () => {
    const stranger = await signUp();
    const known = await signUp("owner@example.com");
    expect(known).toEqual(stranger);
    const [mail] = fx.mailer.to("owner@example.com");
    expect(mail!.subject).toBe(MAIL_SUBJECT_REGISTERED_ALREADY);
    expect(mail!.text).not.toMatch(/\b\d{6}\b/);
    expect(await row("owner@example.com")).toMatchObject({ status: "active", name: "" });
    expect(await signIn("owner@example.com")).toMatchObject({ ok: false, reason: "wrong" });

    const bad = fx.mailer.lastCode(NEW) === "000000" ? "000001" : "000000";
    for (let entry = 0; entry < 6; entry++) {
      expect(await confirm(bad, "owner@example.com")).toEqual(await confirm(bad, NEW));
    }
  });

  it("before the address is confirmed the right password says no more than a wrong one", async () => {
    await signUp();
    expect(await signIn()).toMatchObject({
      ok: false,
      reason: "wrong",
      message: signInMessages.wrongPassword,
    });
  });

  it("whoever holds the inbox wins: what a stranger typed first is worth nothing", async () => {
    await signUp(NEW, "a password of a stranger", "Not Nia");
    const first = fx.mailer.lastCode(NEW);
    fx.clock.advance(1000);
    await signUp();
    const second = fx.mailer.lastCode(NEW);
    if (first !== second) expect(await confirm(first)).toMatchObject({ ok: false });
    expect(await confirm(second)).toMatchObject({ ok: true });
    expect(await signIn(NEW, "a password of a stranger")).toMatchObject({ reason: "wrong" });
    expect(await signIn()).toMatchObject({ reason: "waiting" });
  });

  it("a code confirms only the account made with the same password", async () => {
    await signUp(NEW, "a password of a stranger");
    expect(await confirm(fx.mailer.lastCode(NEW))).toMatchObject({ ok: false, reason: "wrong" });
    expect(await row()).toMatchObject({ emailVerified: false });
  });

  it("someone with an open invite joins at once, with the invited role and apps", async () => {
    await invite(NEW, "editor", ["gridora"]);
    await signUp();
    const result = await confirm(fx.mailer.lastCode(NEW));
    if (!result.ok || result.state !== "joined") throw new Error("not joined");
    expect(await lookupSession(fx.deps, result.token)).toMatchObject({
      member: { email: NEW, name: "Nia New", appScope: ["gridora"] },
      role: { key: "editor" },
    });
    expect((await fx.db.select().from(invites))[0]).toMatchObject({ status: "accepted" });
    expect((await signIn()).ok).toBe(true);
  });

  it("an expired invite does not skip the wait", async () => {
    await invite(NEW);
    fx.clock.advance(8 * DAY_MS);
    await signUp();
    expect(await confirm(fx.mailer.lastCode(NEW))).toEqual({ ok: true, state: "waiting" });
  });

  it("accepting an invite drops the password a stranger registered with that address", async () => {
    await signUp(NEW, "a password of a stranger", "Not Nia");
    const token = await invite(NEW);
    await requestInviteCode(fx.deps, { token });
    expect((await completeInvite(fx.deps, { token, code: fx.mailer.lastCode(NEW) })).ok).toBe(true);
    expect(await row()).toMatchObject({ status: "active", emailVerified: true, name: "" });
    expect(await signIn(NEW, "a password of a stranger")).toMatchObject({ ok: false, reason: "wrong" });
  });

  it("an unconfirmed account is dropped after a day", async () => {
    await signUp("old@example.com");
    fx.clock.advance(DAY_MS + 1000);
    await signUp();
    expect(await row("old@example.com")).toBeUndefined();
    expect(await row()).toBeDefined();
  });

  it("asks for a name and a password of a usable length", async () => {
    expect(await signUp(NEW, PASSWORD, "  ")).toMatchObject({
      status: "invalid",
      message: signInMessages.nameNeeded,
    });
    expect(await signUp(NEW, "x".repeat(PASSWORD_MIN - 1))).toMatchObject({ status: "invalid" });
    expect(await signUp(NEW, "x".repeat(PASSWORD_MAX + 1))).toMatchObject({ status: "invalid" });
    expect(await signUp("nia")).toMatchObject({ status: "invalid", message: signInMessages.invalidEmail });
    expect(await row()).toBeUndefined();
  });

  it("mails one address at most five times an hour", async () => {
    for (let i = 0; i < 5; i++) expect(await signUp()).toEqual({ status: "sent" });
    expect(await signUp()).toMatchObject({ status: "limited" });
    expect(fx.mailer.to(NEW)).toHaveLength(5);
  });

  it("keeps codes and passwords out of the activity log", async () => {
    await signUp();
    const code = fx.mailer.lastCode(NEW);
    await confirm(code);
    const log = JSON.stringify(
      await fx.db.select({ action: activityLog.action, details: activityLog.details }).from(activityLog),
    );
    expect(log).toContain("register.confirmed");
    expect(log).not.toContain(PASSWORD);
    expect(log).not.toContain(code);
  });

  it("two sign-ups at the same moment leave one account that works", async () => {
    await Promise.all([signUp(), signUp()]);
    expect(
      await fx.db
        .select()
        .from(members)
        .where(and(eq(members.email, NEW))),
    ).toHaveLength(1);
    fx.clock.advance(1000);
    await signUp();
    expect(await confirm(fx.mailer.lastCode(NEW))).toMatchObject({ ok: true });
  });
});
