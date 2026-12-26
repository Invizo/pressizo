import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { activityLog, invites, members, roles } from "../db/schema";
import { DAY_MS } from "../auth/policy";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { PERMISSIONS } from "../rbac/permissions";
import { RBAC_MESSAGES } from "../rbac/messages";
import { TEAM_MESSAGES } from "./messages";
import {
  createInvite,
  inspectInvite,
  listInvites,
  resendInvite,
  revokeInvite,
  type TeamActor,
} from "./invites";

describe("invites", () => {
  let fx: AuthFixture;
  let admin: TeamActor;
  let owner: TeamActor;
  const roleId = async (key: string) =>
    (await fx.db.select().from(roles).where(eq(roles.builtInKey, key)))[0]!.id;
  const tokenFrom = (to: string) =>
    fx.mailer
      .to(to)
      .at(-1)!
      .text.match(/\/invite\/([A-Za-z0-9_-]+)/)![1]!;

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
    const [adminRole] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "admin"));
    const [adminRow] = await fx.db
      .insert(members)
      .values({ email: "admin@example.com", name: "Ada Admin", roleId: adminRole!.id })
      .returning({ id: members.id });
    admin = {
      memberId: adminRow!.id,
      roleKey: "admin",
      permissions: PERMISSIONS,
      email: "admin@example.com",
      name: "Ada Admin",
      appScope: null,
    };
  });
  afterAll(async () => fx.close());

  it("an Admin invites a Writer for one app: the email is sent and the invite is pending", async () => {
    const result = await createInvite(fx.deps, admin, {
      email: "  New.Writer@Example.com ",
      roleId: await roleId("writer"),
      appScope: ["gridora"],
    });
    expect(result).toMatchObject({
      ok: true,
      mailed: true,
      invite: {
        email: "new.writer@example.com",
        roleName: "Writer",
        appScope: ["gridora"],
        state: "pending",
      },
    });
    const mail = fx.mailer.to("new.writer@example.com");
    expect(mail).toHaveLength(1);
    expect(mail[0]!.text).toContain("https://studio.example.com/invite/");
    expect(mail[0]!.text).toContain("Writer");
    expect(mail[0]!.text).toContain("7 days");
    const pending = await listInvites(fx.deps);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ roleName: "Writer", appScope: ["gridora"], state: "pending" });
  });

  it("stores only a hash of the token, never the token", async () => {
    const token = tokenFrom("new.writer@example.com");
    const rows = await fx.db.select().from(invites);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toContain(token);
    expect(JSON.stringify(rows[0])).not.toContain(token);
    const log = await fx.db.select().from(activityLog).where(eq(activityLog.action, "invite.sent"));
    expect(JSON.stringify(log)).not.toContain(token);
    expect(log[0]).toMatchObject({ targetLabel: "new.writer@example.com", actorName: "Ada Admin" });
  });

  it("an invite with no app list reaches every app (scope null)", async () => {
    const result = await createInvite(fx.deps, admin, {
      email: "all.apps@example.com",
      roleId: await roleId("editor"),
    });
    expect(result).toMatchObject({ ok: true, invite: { appScope: null } });
  });

  it("refuses to invite above one's own level and sends nothing", async () => {
    const result = await createInvite(fx.deps, admin, {
      email: "boss@example.com",
      roleId: await roleId("owner"),
    });
    expect(result).toMatchObject({ ok: false, status: 403, message: RBAC_MESSAGES.roleAboveOwn });
    expect(fx.mailer.to("boss@example.com")).toHaveLength(0);
    const asOwner = await createInvite(fx.deps, owner, {
      email: "boss@example.com",
      roleId: await roleId("owner"),
    });
    expect(asOwner.ok).toBe(true);
  });

  it("refuses a role holding a permission the inviter lacks", async () => {
    const limited: TeamActor = {
      ...admin,
      roleKey: null,
      permissions: ["workspace.members", "blog.view"],
    };
    const result = await createInvite(fx.deps, limited, {
      email: "limited-target@example.com",
      roleId: await roleId("editor"),
    });
    expect(result).toMatchObject({ ok: false, message: RBAC_MESSAGES.roleAboveOwn });
  });

  it("an inviter limited to some apps cannot invite to others", async () => {
    const scoped: TeamActor = { ...admin, appScope: ["gridora"] };
    const writer = await roleId("writer");
    expect(
      await createInvite(fx.deps, scoped, { email: "a1@example.com", roleId: writer, appScope: ["other"] }),
    ).toMatchObject({ ok: false, status: 403, message: TEAM_MESSAGES.scopeAboveOwn });
    expect(await createInvite(fx.deps, scoped, { email: "a2@example.com", roleId: writer })).toMatchObject({
      ok: false,
      message: TEAM_MESSAGES.scopeAboveOwn,
    });
    expect(
      await createInvite(fx.deps, scoped, { email: "a3@example.com", roleId: writer, appScope: ["gridora"] }),
    ).toMatchObject({ ok: true });
  });

  it("an address that is already a member is refused with no email, suspended people included", async () => {
    await fx.addMember("here@example.com");
    await fx.addMember("paused@example.com", "suspended");
    const writer = await roleId("writer");
    for (const email of ["here@example.com", "Paused@Example.com", "owner@example.com"]) {
      const result = await createInvite(fx.deps, admin, { email, roleId: writer });
      expect(result).toMatchObject({ ok: false, status: 409, message: TEAM_MESSAGES.alreadyMember });
    }
    expect(fx.mailer.to("here@example.com")).toHaveLength(0);
    expect(fx.mailer.to("owner@example.com")).toHaveLength(0);
  });

  it("rejects a bad address, an unknown role and a bad app name", async () => {
    const writer = await roleId("writer");
    expect(await createInvite(fx.deps, admin, { email: "nope", roleId: writer })).toMatchObject({
      ok: false,
      status: 400,
      message: TEAM_MESSAGES.invalidEmail,
    });
    expect(
      await createInvite(fx.deps, admin, {
        email: "x@example.com",
        roleId: "22222222-2222-4222-8222-222222222222",
      }),
    ).toMatchObject({ ok: false, status: 400, message: TEAM_MESSAGES.roleNotFound });
    expect(
      await createInvite(fx.deps, admin, { email: "x@example.com", roleId: writer, appScope: ["Bad Name"] }),
    ).toMatchObject({ ok: false, status: 400, message: TEAM_MESSAGES.scopeInvalid });
  });

  it("the link works for 7 days and then reads as expired", async () => {
    const created = await createInvite(fx.deps, admin, {
      email: "timed@example.com",
      roleId: await roleId("viewer"),
    });
    expect(created.ok).toBe(true);
    const token = tokenFrom("timed@example.com");
    expect(await inspectInvite(fx.deps, token)).toMatchObject({ state: "valid" });
    fx.clock.advance(7 * DAY_MS - 1000);
    expect(await inspectInvite(fx.deps, token)).toMatchObject({ state: "valid" });
    fx.clock.advance(2000);
    expect(await inspectInvite(fx.deps, token)).toEqual({ state: "expired" });
    const listed = (await listInvites(fx.deps)).find((i) => i.email === "timed@example.com");
    expect(listed?.state).toBe("expired");
  });

  it("resending voids the old link and starts a new 7 days", async () => {
    const created = await createInvite(fx.deps, admin, {
      email: "again@example.com",
      roleId: await roleId("viewer"),
    });
    if (!created.ok) throw new Error("setup");
    const oldToken = tokenFrom("again@example.com");
    fx.clock.advance(6 * DAY_MS);
    const resent = await resendInvite(fx.deps, admin, created.invite.id);
    expect(resent).toMatchObject({ ok: true, mailed: true });
    const newToken = tokenFrom("again@example.com");
    expect(newToken).not.toBe(oldToken);
    expect(await inspectInvite(fx.deps, oldToken)).toEqual({ state: "invalid" });
    fx.clock.advance(2 * DAY_MS);
    expect(await inspectInvite(fx.deps, newToken)).toMatchObject({ state: "valid" });
  });

  it("inviting an address that already has a pending invite replaces the old link", async () => {
    const viewer = await roleId("viewer");
    await createInvite(fx.deps, admin, { email: "twice@example.com", roleId: viewer });
    const first = tokenFrom("twice@example.com");
    await createInvite(fx.deps, admin, { email: "twice@example.com", roleId: await roleId("writer") });
    expect(await inspectInvite(fx.deps, first)).toEqual({ state: "invalid" });
    const mine = (await listInvites(fx.deps)).filter((i) => i.email === "twice@example.com");
    expect(mine).toHaveLength(1);
    expect(mine[0]!.roleName).toBe("Writer");
  });

  it("a revoked invite is no longer valid and drops off the pending list", async () => {
    const created = await createInvite(fx.deps, admin, {
      email: "revoked@example.com",
      roleId: await roleId("viewer"),
    });
    if (!created.ok) throw new Error("setup");
    const token = tokenFrom("revoked@example.com");
    expect(await revokeInvite(fx.deps, admin, created.invite.id)).toMatchObject({ ok: true });
    expect(await inspectInvite(fx.deps, token)).toEqual({ state: "invalid" });
    expect((await listInvites(fx.deps)).some((i) => i.email === "revoked@example.com")).toBe(false);
    expect(await resendInvite(fx.deps, admin, created.invite.id)).toMatchObject({
      ok: false,
      status: 409,
      message: TEAM_MESSAGES.inviteNotPending,
    });
    const log = await fx.db.select().from(activityLog).where(eq(activityLog.action, "invite.revoked"));
    expect(log).toHaveLength(1);
  });

  it("an invite that was used reads as invalid", async () => {
    await createInvite(fx.deps, admin, { email: "used@example.com", roleId: await roleId("viewer") });
    const token = tokenFrom("used@example.com");
    await fx.db
      .update(invites)
      .set({ status: "accepted", acceptedAt: fx.clock.now })
      .where(eq(invites.email, "used@example.com"));
    expect(await inspectInvite(fx.deps, token)).toEqual({ state: "invalid" });
  });

  it("an unknown token is invalid and nothing is created", async () => {
    expect(await inspectInvite(fx.deps, "not-a-real-token")).toEqual({ state: "invalid" });
    expect(await inspectInvite(fx.deps, "")).toEqual({ state: "invalid" });
    const all = await fx.db.select().from(members).where(eq(members.email, "not-a-real-token"));
    expect(all).toHaveLength(0);
  });

  it("a resend or revoke of an unknown invite answers not found", async () => {
    const missing = "33333333-3333-4333-8333-333333333333";
    expect(await resendInvite(fx.deps, admin, missing)).toMatchObject({ ok: false, status: 404 });
    expect(await revokeInvite(fx.deps, admin, "not-a-uuid")).toMatchObject({ ok: false, status: 404 });
  });

  it("only an Owner can resend an Owner invite", async () => {
    const created = await createInvite(fx.deps, owner, {
      email: "ownerinvite@example.com",
      roleId: await roleId("owner"),
    });
    if (!created.ok) throw new Error("setup");
    expect(await resendInvite(fx.deps, admin, created.invite.id)).toMatchObject({
      ok: false,
      message: RBAC_MESSAGES.roleAboveOwn,
    });
    expect(await resendInvite(fx.deps, owner, created.invite.id)).toMatchObject({ ok: true });
  });

  it("a mail failure keeps the invite and says so", async () => {
    const original = fx.mailer.send.bind(fx.mailer);
    fx.mailer.send = async () => {
      throw new Error("smtp down");
    };
    const result = await createInvite(fx.deps, admin, {
      email: "mailfail@example.com",
      roleId: await roleId("viewer"),
    });
    fx.mailer.send = original;
    expect(result).toMatchObject({ ok: true, mailed: false });
  });
});
