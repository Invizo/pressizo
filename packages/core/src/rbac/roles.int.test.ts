import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { activityLog, members, roles } from "../db/schema";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { RBAC_MESSAGES } from "./messages";
import { PERMISSIONS } from "./permissions";
import { createRole, deleteRole, listRoles, updateRole, type RoleActor } from "./roles";

describe("custom roles", () => {
  let fx: AuthFixture;
  let admin: RoleActor;
  beforeAll(async () => {
    fx = await createAuthFixture();
    admin = {
      memberId: fx.ownerId,
      roleKey: "admin",
      permissions: PERMISSIONS,
      email: "owner@example.com",
      name: "Owner",
    };
  });
  afterAll(async () => fx.close());

  const limited: RoleActor = {
    memberId: "11111111-1111-4111-8111-111111111111",
    roleKey: null,
    permissions: ["blog.view", "workspace.roles"],
    email: "limited@example.com",
    name: "Limited",
  };

  it("an Admin creates a Reviewer role and it is listed after the built-in roles", async () => {
    const result = await createRole(fx.db, admin, {
      name: "  Reviewer ",
      permissions: ["blog.view", "social.approve"],
    });
    expect(result).toMatchObject({ ok: true, role: { name: "Reviewer", memberCount: 0 } });
    const all = await listRoles(fx.db);
    expect(all.at(-1)?.name).toBe("Reviewer");
    expect(all.filter((r) => r.builtInKey)).toHaveLength(6);
    expect(all.find((r) => r.name === "Reviewer")?.appScope).toBeNull();
  });

  it("counts the people who hold each role, the Owner included", async () => {
    const owner = (await listRoles(fx.db)).find((r) => r.builtInKey === "owner");
    expect(owner?.memberCount).toBe(1);
  });

  it("refuses a role holding a permission its creator lacks, on create and on change", async () => {
    const create = await createRole(fx.db, limited, { name: "Too much", permissions: ["blog.publish"] });
    expect(create).toMatchObject({ ok: false, status: 403, message: RBAC_MESSAGES.roleAboveOwn });
    const mine = await createRole(fx.db, limited, { name: "Mine", permissions: ["blog.view"] });
    expect(mine.ok).toBe(true);
    if (!mine.ok) return;
    const edit = await updateRole(fx.db, limited, mine.role.id, {
      permissions: ["blog.view", "blog.delete"],
    });
    expect(edit).toMatchObject({ ok: false, status: 403, message: RBAC_MESSAGES.roleAboveOwn });
    expect((await listRoles(fx.db)).find((r) => r.id === mine.role.id)?.permissions).toEqual(["blog.view"]);
  });

  it("refuses to give Set up connections to any role, on create and on change", async () => {
    const owner: RoleActor = { ...admin, roleKey: "owner", permissions: PERMISSIONS };
    const create = await createRole(fx.db, owner, { name: "Setup crew", permissions: ["workspace.setup"] });
    expect(create).toMatchObject({ ok: false, status: 403, code: "locked" });
    const made = await createRole(fx.db, owner, { name: "Helpers", permissions: ["blog.view"] });
    if (!made.ok) throw new Error("setup failed");
    const change = await updateRole(fx.db, owner, made.role.id, {
      permissions: ["blog.view", "workspace.setup"],
    });
    expect(change).toMatchObject({ ok: false, status: 403, message: RBAC_MESSAGES.lockedPermission });
  });

  it("Owner cannot be renamed, changed or deleted, by anyone", async () => {
    const [owner] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "owner"));
    for (const result of [
      await updateRole(fx.db, admin, owner!.id, { name: "Boss" }),
      await updateRole(fx.db, admin, owner!.id, { permissions: ["blog.view"] }),
      await updateRole(fx.db, admin, owner!.id, { appScope: ["gridora"] }),
      await deleteRole(fx.db, admin, owner!.id),
    ]) {
      expect(result).toMatchObject({ ok: false, status: 403, code: "owner_fixed" });
      expect(result.ok === false && result.message).toBe("The Owner role always has full access");
    }
  });

  it("a starting role is an ordinary role: Editor can be edited and renamed", async () => {
    const [editor] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "editor"));
    const result = await updateRole(fx.db, admin, editor!.id, {
      name: "Section editor",
      permissions: editor!.permissions.filter((p) => p !== "blog.delete"),
    });
    expect(result).toMatchObject({ ok: true, role: { name: "Section editor" } });
    const [after] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "editor"));
    expect(after!.permissions).not.toContain("blog.delete");
  });

  it("a starting role that nobody holds can be deleted", async () => {
    const [viewer] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "social_manager"));
    expect(await deleteRole(fx.db, admin, viewer!.id)).toMatchObject({ ok: true });
    expect((await listRoles(fx.db)).some((r) => r.name === "Social manager")).toBe(false);
  });

  it("refuses an edit that takes Manage roles away from the role the actor holds", async () => {
    const [adminRole] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "admin"));
    const self: RoleActor = { ...admin, roleId: adminRole!.id };
    const result = await updateRole(fx.db, self, adminRole!.id, {
      permissions: adminRole!.permissions.filter((p) => p !== "workspace.roles"),
    });
    expect(result).toMatchObject({
      ok: false,
      status: 403,
      code: "lockout",
      message: RBAC_MESSAGES.selfLockout,
    });
    // other edits to the same role are fine
    const fine = await updateRole(fx.db, self, adminRole!.id, {
      permissions: adminRole!.permissions.filter((p) => p !== "blog.delete"),
    });
    expect(fine.ok).toBe(true);
    // another person without that role may remove it
    const other: RoleActor = { ...admin, roleId: "00000000-0000-4000-8000-000000000000" };
    const again = await updateRole(fx.db, other, adminRole!.id, {
      permissions: adminRole!.permissions.filter((p) => p !== "workspace.roles" && p !== "blog.delete"),
    });
    expect(again.ok).toBe(true);
  });

  it("sets and clears a role's app scope", async () => {
    const made = await createRole(fx.db, admin, {
      name: "Gridora crew",
      permissions: ["blog.view"],
      appScope: ["gridora"],
    });
    expect(made).toMatchObject({ ok: true, role: { appScope: ["gridora"] } });
    if (!made.ok) return;
    const cleared = await updateRole(fx.db, admin, made.role.id, { appScope: null });
    expect(cleared).toMatchObject({ ok: true, role: { appScope: null } });
    const bad = await updateRole(fx.db, admin, made.role.id, { appScope: "gridora" });
    expect(bad).toMatchObject({ ok: false, status: 400, code: "scope_invalid" });
  });

  it("validates names and permission keys, and keeps names unique ignoring case", async () => {
    expect(await createRole(fx.db, admin, { name: "   ", permissions: [] })).toMatchObject({ status: 400 });
    expect(await createRole(fx.db, admin, { name: "x".repeat(41), permissions: [] })).toMatchObject({
      status: 400,
    });
    expect(await createRole(fx.db, admin, { name: "Ok", permissions: ["blog.fly"] })).toMatchObject({
      code: "unknown_permission",
    });
    expect(await createRole(fx.db, admin, { name: "reviewer", permissions: [] })).toMatchObject({
      status: 409,
      code: "name_taken",
    });
    expect(await createRole(fx.db, admin, { name: "WRITER", permissions: [] })).toMatchObject({
      code: "name_taken",
    });
  });

  it("renames and edits a custom role and logs it", async () => {
    const made = await createRole(fx.db, admin, { name: "Temp", permissions: ["blog.view"] });
    if (!made.ok) throw new Error("setup");
    const edited = await updateRole(fx.db, admin, made.role.id, {
      name: "Temp two",
      permissions: ["blog.view", "blog.upload"],
    });
    expect(edited).toMatchObject({
      ok: true,
      role: { name: "Temp two", permissions: ["blog.view", "blog.upload"] },
    });
    const log = await fx.db.select().from(activityLog).where(eq(activityLog.action, "role.updated"));
    expect(log.at(-1)).toMatchObject({ targetLabel: "Temp two", actorEmail: "owner@example.com" });
  });

  it("refuses deleting a role in use and names the two members", async () => {
    const made = await createRole(fx.db, admin, { name: "In use", permissions: ["blog.view"] });
    if (!made.ok) throw new Error("setup");
    const a = await fx.addMember("ada@example.com");
    const b = await fx.addMember("grace@example.com");
    await fx.db.update(members).set({ roleId: made.role.id, name: "Ada Example" }).where(eq(members.id, a));
    await fx.db.update(members).set({ roleId: made.role.id, name: "Grace Example" }).where(eq(members.id, b));
    const refused = await deleteRole(fx.db, admin, made.role.id);
    expect(refused).toMatchObject({
      ok: false,
      status: 409,
      code: "in_use",
      holders: ["Ada Example", "Grace Example"],
      message: "This role is in use by Ada Example and Grace Example. Move them to another role first.",
    });
    const [viewer] = await fx.db.select().from(roles).where(eq(roles.builtInKey, "viewer"));
    await fx.db.update(members).set({ roleId: viewer!.id }).where(eq(members.roleId, made.role.id));
    expect(await deleteRole(fx.db, admin, made.role.id)).toMatchObject({ ok: true });
  });

  it("an unknown or malformed id is 404", async () => {
    expect(await deleteRole(fx.db, admin, "not-an-id")).toMatchObject({ status: 404 });
    expect(await updateRole(fx.db, admin, "22222222-2222-4222-8222-222222222222", {})).toMatchObject({
      status: 404,
    });
  });
});
