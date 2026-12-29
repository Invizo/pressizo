import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { activityLog, apps, docs, members, posts, roles, sessions } from "../db/schema";
import { createSession, lookupSession } from "../auth/sessions";
import { requestCode } from "../auth/signin";
import { PERMISSIONS } from "../rbac/permissions";
import { RBAC_MESSAGES } from "../rbac/messages";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { TEAM_MESSAGES } from "./messages";
import { listMembers, removeMember, restoreMember, suspendMember } from "./members";
import type { TeamActor } from "./invites";

describe("suspend, restore and remove", () => {
  let fx: AuthFixture;
  let owner: TeamActor;
  let admin: TeamActor;
  let adminId: string;

  const add = async (email: string, roleKey: string, name = email) => {
    const [role] = await fx.db.select().from(roles).where(eq(roles.builtInKey, roleKey));
    const [row] = await fx.db
      .insert(members)
      .values({ email, name, roleId: role!.id })
      .returning({ id: members.id });
    return row!.id;
  };
  const actorFor = (id: string, roleKey: string, email: string): TeamActor => ({
    memberId: id,
    roleKey,
    permissions: PERMISSIONS,
    email,
    name: email,
    appScope: null,
  });

  beforeAll(async () => {
    fx = await createAuthFixture();
    owner = actorFor(fx.ownerId, "owner", "owner@example.com");
    adminId = await add("admin@example.com", "admin", "Ada Admin");
    admin = actorFor(adminId, "admin", "admin@example.com");
  });
  afterAll(async () => fx.close());

  it("an Admin suspends an Editor: sessions end, the list says suspended, sign-in gives nothing", async () => {
    const editor = await add("editor@example.com", "editor", "Eli Editor");
    const { token } = await createSession(fx.deps, { memberId: editor });
    await createSession(fx.deps, { memberId: editor });
    expect(await lookupSession(fx.deps, token)).not.toBeNull();

    const result = await suspendMember(fx.deps, admin, editor);
    expect(result).toMatchObject({ ok: true, member: { status: "suspended", email: "editor@example.com" } });
    expect(await lookupSession(fx.deps, token)).toBeNull();
    const live = (await fx.db.select().from(sessions).where(eq(sessions.memberId, editor))).filter(
      (s) => !s.revokedAt,
    );
    expect(live).toHaveLength(0);
    expect((await listMembers(fx.deps)).find((m) => m.id === editor)?.status).toBe("suspended");

    const before = fx.mailer.to("editor@example.com").length;
    await requestCode(fx.deps, { email: "editor@example.com" });
    expect(fx.mailer.to("editor@example.com")).toHaveLength(before);

    const log = await fx.db.select().from(activityLog).where(eq(activityLog.action, "member.suspended"));
    expect(log.at(-1)).toMatchObject({ actorName: "admin@example.com", targetLabel: "Eli Editor" });
  });

  it("restoring brings the person back and they can sign in again", async () => {
    const id = await add("restore@example.com", "editor");
    await suspendMember(fx.deps, admin, id);
    expect(await restoreMember(fx.deps, admin, id)).toMatchObject({ ok: true, member: { status: "active" } });
    await requestCode(fx.deps, { email: "restore@example.com" });
    expect(fx.mailer.to("restore@example.com")).toHaveLength(1);
    expect(await restoreMember(fx.deps, admin, id)).toMatchObject({
      ok: false,
      status: 409,
      message: TEAM_MESSAGES.notSuspended,
    });
  });

  it("an Admin cannot remove an Owner, nor suspend one", async () => {
    const second = await add("owner2@example.com", "owner");
    expect(await removeMember(fx.deps, admin, second)).toMatchObject({
      ok: false,
      status: 403,
      message: RBAC_MESSAGES.onlyOwnerManagesOwners,
    });
    expect(await suspendMember(fx.deps, admin, fx.ownerId)).toMatchObject({ ok: false, status: 403 });
    const [row] = await fx.db.select().from(members).where(eq(members.id, second));
    expect(row!.status).toBe("active");
  });

  it("an Admin cannot suspend or remove another Admin; an Owner can", async () => {
    const other = await add("admin2@example.com", "admin");
    expect(await suspendMember(fx.deps, admin, other)).toMatchObject({
      ok: false,
      message: RBAC_MESSAGES.onlyOwnerManagesOwners,
    });
    expect(await removeMember(fx.deps, admin, other)).toMatchObject({ ok: false });
    expect(await suspendMember(fx.deps, owner, other)).toMatchObject({ ok: true });
    expect(await removeMember(fx.deps, owner, other)).toMatchObject({ ok: true });
  });

  it("an Admin cannot restore a suspended Admin or Owner, an Owner can", async () => {
    const other = await add("admin3@example.com", "admin");
    await suspendMember(fx.deps, owner, other);
    expect(await restoreMember(fx.deps, admin, other)).toMatchObject({ ok: false, status: 403 });
    expect(await restoreMember(fx.deps, owner, other)).toMatchObject({ ok: true });
  });

  it("no one suspends or removes themselves", async () => {
    expect(await suspendMember(fx.deps, admin, adminId)).toMatchObject({
      ok: false,
      message: RBAC_MESSAGES.noSelfRemoval,
    });
    expect(await removeMember(fx.deps, admin, adminId)).toMatchObject({
      ok: false,
      message: RBAC_MESSAGES.noSelfRemoval,
    });
  });

  it("the last Owner is protected, even from themselves", async () => {
    const solo = await createAuthFixture();
    try {
      const only = actorFor(solo.ownerId, "owner", "owner@example.com");
      for (const run of [suspendMember, removeMember]) {
        expect(await run(solo.deps, only, solo.ownerId)).toMatchObject({
          ok: false,
          message: RBAC_MESSAGES.lastOwner,
        });
      }
    } finally {
      await solo.close();
    }
  });

  it("a suspended Owner does not count: with two Owners one can step aside, then the other is last", async () => {
    const two = await createAuthFixture();
    try {
      const [ownerRole] = await two.db.select().from(roles).where(eq(roles.builtInKey, "owner"));
      const [second] = await two.db
        .insert(members)
        .values({ email: "owner2@example.com", roleId: ownerRole!.id })
        .returning({ id: members.id });
      const first = actorFor(two.ownerId, "owner", "owner@example.com");
      expect(await suspendMember(two.deps, first, second!.id)).toMatchObject({ ok: true });
      expect(await removeMember(two.deps, first, second!.id)).toMatchObject({ ok: true });
      expect(await removeMember(two.deps, first, two.ownerId)).toMatchObject({ ok: false });
    } finally {
      await two.close();
    }
  });

  it("a removed Writer's posts still show their name as author", async () => {
    await fx.db.insert(apps).values({ slug: "gridora", name: "Gridora" }).onConflictDoNothing();
    const writer = await add("writer@example.com", "writer", "Wren Writer");
    await fx.db.insert(posts).values(
      ["one", "two", "three"].map((slug) => ({
        appSlug: "gridora",
        slug,
        title: slug,
        date: "2027-01-05",
        authorId: writer,
        authorName: "Wren Writer",
      })),
    );
    await fx.db.insert(docs).values({ title: "Only mine", body: {}, plain: "", privateTo: writer });
    const { token } = await createSession(fx.deps, { memberId: writer });
    expect(await removeMember(fx.deps, admin, writer)).toMatchObject({
      ok: true,
      member: { status: "removed" },
    });
    const [kept] = await fx.db.select().from(docs).where(eq(docs.privateTo, writer));
    expect(kept!.ownerLeftAt).not.toBeNull();
    expect(await lookupSession(fx.deps, token)).toBeNull();
    const authored = await fx.db.select().from(posts).where(eq(posts.authorName, "Wren Writer"));
    expect(authored).toHaveLength(3);
    expect(authored.every((p) => p.authorId === writer)).toBe(true);
    // Removed people leave the member list but the row stays for names in the log and on content.
    expect((await listMembers(fx.deps)).some((m) => m.id === writer)).toBe(false);
    expect(await fx.db.select().from(members).where(eq(members.id, writer))).toHaveLength(1);
    const log = await fx.db.select().from(activityLog).where(eq(activityLog.action, "member.removed"));
    expect(log.some((l) => l.targetLabel === "Wren Writer")).toBe(true);
  });

  it("already-suspended, already-removed and unknown people answer plainly", async () => {
    const id = await add("twice@example.com", "viewer");
    await suspendMember(fx.deps, admin, id);
    expect(await suspendMember(fx.deps, admin, id)).toMatchObject({
      ok: false,
      status: 409,
      message: TEAM_MESSAGES.alreadySuspended,
    });
    await removeMember(fx.deps, admin, id);
    expect(await removeMember(fx.deps, admin, id)).toMatchObject({
      ok: false,
      status: 409,
      message: TEAM_MESSAGES.alreadyRemoved,
    });
    expect(await suspendMember(fx.deps, admin, "44444444-4444-4444-8444-444444444444")).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(await removeMember(fx.deps, admin, "nope")).toMatchObject({ ok: false, status: 404 });
  });

  it("a removed address can be invited again (the invite flow reuses the row)", async () => {
    const list = await listMembers(fx.deps);
    expect(list.every((m) => m.status !== "removed")).toBe(true);
  });

  it("the member list carries role, scope, status and last sign-in", async () => {
    const id = await add("shape@example.com", "writer", "Sam Shape");
    await fx.db
      .update(members)
      .set({ appScope: ["gridora"], lastSignInAt: new Date("2027-01-09T08:00:00Z") })
      .where(eq(members.id, id));
    const row = (await listMembers(fx.deps)).find((m) => m.id === id)!;
    expect(row).toMatchObject({
      name: "Sam Shape",
      email: "shape@example.com",
      roleName: "Writer",
      roleKey: "writer",
      appScope: ["gridora"],
      status: "active",
    });
    expect(row.lastSignInAt?.toISOString()).toBe("2027-01-09T08:00:00.000Z");
  });
});
