import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSession, lookupSession } from "../auth/sessions";
import { register, confirmRegistration } from "../auth/register";
import { signInWithPassword } from "../auth/signin";
import { activityLog, invites, members, roles } from "../db/schema";
import { BUILT_IN_ROLES, PERMISSIONS } from "../rbac/permissions";
import { RBAC_MESSAGES } from "../rbac/messages";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { createInvite, type TeamActor } from "./invites";
import { changeAccess, listMembers } from "./members";
import { TEAM_MESSAGES } from "./messages";
import { approveRegistration, declineRegistration, listRegistrations } from "./registrations";

const PASSWORD = "seven quiet green boats";

describe("who gets in and with what", () => {
  let fx: AuthFixture;
  let owner: TeamActor;
  let admin: TeamActor;
  const roleId = async (key: string) =>
    (await fx.db.select().from(roles).where(eq(roles.builtInKey, key)))[0]!.id;
  const add = async (email: string, key: string, appScope: string[] | null = null) => {
    const [row] = await fx.db
      .insert(members)
      .values({ email, name: email, roleId: await roleId(key), appScope, emailVerified: true })
      .returning({ id: members.id });
    return row!.id;
  };
  const waiting = async (email: string) => {
    const input = { email, password: PASSWORD };
    await (
      await register(fx.deps, { ...input, name: "Nia New" })
    ).settled;
    await (
      await confirmRegistration(fx.deps, { ...input, code: fx.mailer.lastCode(email) })
    ).settled;
    return (await listRegistrations(fx.deps)).find((r) => r.email === email)!.id;
  };
  const rowOf = async (id: string) => (await fx.db.select().from(members).where(eq(members.id, id)))[0]!;

  beforeAll(async () => {
    fx = await createAuthFixture();
    const actor = (memberId: string, key: "owner" | "admin", email: string): TeamActor => ({
      memberId,
      roleKey: key,
      permissions: BUILT_IN_ROLES.find((r) => r.key === key)!.permissions,
      email,
      name: email,
      appScope: null,
    });
    owner = actor(fx.ownerId, "owner", "owner@example.com");
    admin = actor(await add("admin@example.com", "admin"), "admin", "admin@example.com");
  });
  afterAll(async () => fx.close());

  describe("letting someone in", () => {
    it("lists only confirmed people, apart from the members", async () => {
      await (
        await register(fx.deps, { email: "typo@example.com", password: PASSWORD, name: "T" })
      ).settled;
      await waiting("lists@example.com");
      expect((await listRegistrations(fx.deps)).map((r) => r.email)).toEqual(["lists@example.com"]);
      const emails = (await listMembers(fx.deps)).map((m) => m.email);
      expect(emails).not.toContain("lists@example.com");
      expect(emails).not.toContain("typo@example.com");
    });

    it("an Admin approves with a role and apps; the person can sign in and is told", async () => {
      const id = await waiting("approved@example.com");
      const role = await roleId("writer");
      const result = await approveRegistration(fx.deps, admin, id, { roleId: role, appScope: ["gridora"] });
      if (!result.ok) throw new Error(result.message);
      await result.settled;
      expect(fx.mailer.to("approved@example.com").at(-1)!.text).toContain("Your role is Writer");
      const { result: signedIn } = await signInWithPassword(fx.deps, {
        email: "approved@example.com",
        password: PASSWORD,
      });
      if (!signedIn.ok) throw new Error(signedIn.message);
      expect(await lookupSession(fx.deps, signedIn.token)).toMatchObject({
        member: { appScope: ["gridora"], name: "Nia New" },
        role: { key: "writer" },
      });
      expect(await approveRegistration(fx.deps, admin, id, { roleId: role })).toMatchObject({ status: 409 });
    });

    it("holds the approver to the rules for inviting", async () => {
      const id = await waiting("rules@example.com");
      const ownerRole = await roleId("owner");
      const writer = await roleId("writer");
      const scoped = { ...admin, appScope: ["gridora"] };
      expect(await approveRegistration(fx.deps, admin, id, { roleId: ownerRole })).toMatchObject({
        status: 403,
        message: RBAC_MESSAGES.roleAboveOwn,
      });
      expect(await approveRegistration(fx.deps, scoped, id, { roleId: writer })).toMatchObject({
        status: 403,
        message: TEAM_MESSAGES.scopeAboveOwn,
      });
      expect(await approveRegistration(fx.deps, admin, id, { roleId: "x" })).toMatchObject({ status: 400 });
      expect(
        await approveRegistration(fx.deps, owner, id, { roleId: ownerRole, appScope: ["gridora"] }),
      ).toMatchObject({ status: 400, message: TEAM_MESSAGES.ownerAllApps });
      expect(await rowOf(id)).toMatchObject({ status: "pending", roleId: null });
    });

    it("declining keeps them out, also when they register again; an invite brings them in", async () => {
      const email = "declined@example.com";
      const id = await waiting(email);
      expect(await declineRegistration(fx.deps, admin, id)).toMatchObject({ ok: true });
      expect(await rowOf(id)).toMatchObject({ status: "removed" });
      await (
        await register(fx.deps, { email, password: PASSWORD, name: "Nia" })
      ).settled;
      expect((await listRegistrations(fx.deps)).some((r) => r.email === email)).toBe(false);
      const { result } = await signInWithPassword(fx.deps, { email, password: PASSWORD });
      expect(result).toMatchObject({ ok: false, reason: "wrong" });
      expect(await createInvite(fx.deps, admin, { email, roleId: await roleId("viewer") })).toMatchObject({
        ok: true,
      });
    });

    it("cannot be used on a member, or on someone who has not confirmed", async () => {
      const member = await add("already@example.com", "viewer");
      const input = { roleId: await roleId("viewer") };
      await (
        await register(fx.deps, { email: "later@example.com", password: PASSWORD, name: "L" })
      ).settled;
      const [unconfirmed] = await fx.db.select().from(members).where(eq(members.email, "later@example.com"));
      for (const id of [member, unconfirmed!.id, fx.ownerId, "x"]) {
        expect(await approveRegistration(fx.deps, owner, id, input)).toMatchObject({ status: 409 });
        expect(await declineRegistration(fx.deps, owner, id)).toMatchObject({ status: 409 });
      }
      expect(await rowOf(fx.ownerId)).toMatchObject({ status: "active" });
    });

    it("inviting someone who waits points to the list; someone unconfirmed can be invited", async () => {
      await waiting("inline@example.com");
      const input = { roleId: await roleId("viewer") };
      expect(await createInvite(fx.deps, admin, { ...input, email: "inline@example.com" })).toMatchObject({
        status: 409,
        message: TEAM_MESSAGES.alreadyWaiting,
      });
      await (
        await register(fx.deps, { email: "half@example.com", password: PASSWORD, name: "H" })
      ).settled;
      expect((await createInvite(fx.deps, admin, { ...input, email: "half@example.com" })).ok).toBe(true);
    });
  });

  describe("changing a role and apps", () => {
    it("applies to the next request of someone who is signed in, and is logged", async () => {
      const id = await add("moves@example.com", "editor");
      const { token } = await createSession(fx.deps, { memberId: id });
      const result = await changeAccess(fx.deps, admin, id, {
        roleId: await roleId("viewer"),
        appScope: ["gridora"],
      });
      expect(result).toMatchObject({ ok: true, member: { roleKey: "viewer", appScope: ["gridora"] } });
      expect(await lookupSession(fx.deps, token)).toMatchObject({
        role: { key: "viewer" },
        member: { appScope: ["gridora"] },
      });
      const log = await fx.db
        .select()
        .from(activityLog)
        .where(eq(activityLog.action, "member.access_changed"));
      expect(log.at(-1)).toMatchObject({
        targetId: id,
        details: { roleFrom: "Editor", roleTo: "Viewer", appsFrom: "all", appsTo: ["gridora"] },
      });
    });

    it("an Admin cannot touch an Owner or another Admin, or make an Owner", async () => {
      const other = await add("admin2@example.com", "admin");
      const viewer = { roleId: await roleId("viewer") };
      for (const id of [fx.ownerId, other]) {
        const result = await changeAccess(fx.deps, admin, id, viewer);
        expect(result.ok).toBe(false);
      }
      const person = await add("person@example.com", "viewer");
      expect(await changeAccess(fx.deps, admin, person, { roleId: await roleId("owner") })).toMatchObject({
        status: 403,
        message: RBAC_MESSAGES.roleAboveOwn,
      });
    });

    it("the last Owner stays one, also when two Owners demote each other at once", async () => {
      const adminRole = { roleId: await roleId("admin") };
      expect(await changeAccess(fx.deps, owner, fx.ownerId, adminRole)).toMatchObject({
        status: 403,
        message: RBAC_MESSAGES.lastOwner,
      });
      const second = await add("owner2@example.com", "owner");
      const results = await Promise.all([
        changeAccess(fx.deps, owner, second, adminRole),
        changeAccess(fx.deps, { ...owner, memberId: second }, fx.ownerId, adminRole),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      await fx.db
        .update(members)
        .set({ roleId: await roleId("owner") })
        .where(eq(members.id, fx.ownerId));
    });

    it("someone limited to an app cannot change access outside it, in either direction", async () => {
      const scoped = { ...admin, permissions: PERMISSIONS, appScope: ["gridora"] };
      const wide = await add("wide@example.com", "writer");
      const narrow = await add("narrow@example.com", "writer", ["gridora"]);
      const input = { roleId: await roleId("viewer"), appScope: ["gridora"] };
      expect(await changeAccess(fx.deps, scoped, wide, input)).toMatchObject({ status: 403 });
      expect(await changeAccess(fx.deps, scoped, narrow, { roleId: input.roleId })).toMatchObject({
        status: 403,
      });
      expect(await changeAccess(fx.deps, scoped, narrow, input)).toMatchObject({ ok: true });
    });

    it("does not reach people who wait or were removed", async () => {
      const id = await waiting("queue@example.com");
      const input = { roleId: await roleId("viewer") };
      expect(await changeAccess(fx.deps, owner, id, input)).toMatchObject({ status: 404 });
      const gone = await add("gone@example.com", "viewer");
      await fx.db.update(members).set({ status: "removed" }).where(eq(members.id, gone));
      expect(await changeAccess(fx.deps, owner, gone, input)).toMatchObject({ status: 404 });
      expect(await fx.db.select().from(invites).where(eq(invites.email, "queue@example.com"))).toEqual([]);
    });
  });
});
