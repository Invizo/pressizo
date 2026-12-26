import { describe, expect, it } from "vitest";
import { RBAC_MESSAGES } from "./messages";
import { BUILT_IN_ROLES, PERMISSIONS } from "./permissions";
import {
  checkAssignRole,
  checkGrantPermissions,
  checkLockedPermissions,
  checkMemberChange,
  type Actor,
} from "./rules";

const roleOf = (key: string) => BUILT_IN_ROLES.find((r) => r.key === key)!;
const actorOf = (key: string, memberId = "actor"): Actor => ({
  memberId,
  roleKey: key,
  permissions: roleOf(key).permissions,
});
const target = (key: string, id = "target") => ({ id, roleKey: key });

describe("messages", () => {
  it("are the spec's words", () => {
    expect(RBAC_MESSAGES.roleAboveOwn).toBe("You can't give a role with more access than your own");
    expect(RBAC_MESSAGES.lastOwner).toBe("A workspace needs at least one Owner");
  });
});

describe("a role may not hold permissions its creator lacks", () => {
  it("refuses a permission the actor does not hold", () => {
    const custom: Actor = { memberId: "a", roleKey: null, permissions: ["blog.view", "workspace.roles"] };
    expect(checkGrantPermissions(custom, ["blog.view"], [])).toEqual({ ok: true });
    expect(checkGrantPermissions(custom, ["blog.view", "blog.publish"], [])).toEqual({
      ok: false,
      code: "role_above_own",
      message: RBAC_MESSAGES.roleAboveOwn,
    });
  });
  it("lets an Admin grant every permission it holds", () => {
    const held = PERMISSIONS.filter((p) => p !== "workspace.setup");
    expect(checkGrantPermissions(actorOf("admin"), held, []).ok).toBe(true);
  });
  it("refuses an Admin granting Set up connections, which it does not hold", () => {
    expect(checkGrantPermissions(actorOf("admin"), ["workspace.setup"], []).ok).toBe(false);
  });
  it("ignores permissions the role already had when only renaming or trimming", () => {
    const custom: Actor = { memberId: "a", roleKey: null, permissions: ["workspace.roles"] };
    expect(checkGrantPermissions(custom, ["blog.publish"], ["blog.publish", "blog.view"]).ok).toBe(true);
  });
});

describe("locked permissions", () => {
  it("refuses adding Set up connections to any role, even by an Owner", () => {
    expect(checkLockedPermissions(["blog.view", "workspace.setup"], [])).toEqual({
      ok: false,
      code: "locked",
      message: RBAC_MESSAGES.lockedPermission,
    });
  });
  it("allows roles that do not carry it", () => {
    expect(
      checkLockedPermissions(
        PERMISSIONS.filter((p) => p !== "workspace.setup"),
        [],
      ),
    ).toEqual({ ok: true });
  });
  it("says it in plain words", () => {
    expect(RBAC_MESSAGES.lockedPermission).toBe(
      "Set up connections is always Owner only and can't be given to another role",
    );
  });
});

describe("assigning a role (invite or change)", () => {
  it("refuses a role with permissions the actor lacks", () => {
    const refusal = checkAssignRole(actorOf("editor"), roleOf("admin"));
    expect(refusal).toMatchObject({ ok: false, message: RBAC_MESSAGES.roleAboveOwn });
  });
  it("refuses an Admin inviting an Owner even though both hold every permission", () => {
    expect(checkAssignRole(actorOf("admin"), roleOf("owner"))).toMatchObject({
      ok: false,
      message: RBAC_MESSAGES.roleAboveOwn,
    });
  });
  it("lets an Owner assign any role and an Admin assign Admin and below", () => {
    for (const r of BUILT_IN_ROLES) expect(checkAssignRole(actorOf("owner"), r).ok).toBe(true);
    for (const r of BUILT_IN_ROLES.filter((r) => r.key !== "owner")) {
      expect(checkAssignRole(actorOf("admin"), r).ok).toBe(true);
    }
  });
});

describe("changing members", () => {
  const owners = 2;
  it("only an Owner suspends or removes an Admin or an Owner", () => {
    for (const action of ["suspend", "remove"] as const) {
      for (const key of ["admin", "owner"]) {
        expect(checkMemberChange(actorOf("admin"), { action, target: target(key) }, owners)).toMatchObject({
          ok: false,
          message: RBAC_MESSAGES.onlyOwnerManagesOwners,
        });
        expect(checkMemberChange(actorOf("owner"), { action, target: target(key) }, owners).ok).toBe(true);
      }
    }
  });
  it("an Admin may suspend or remove an Editor", () => {
    expect(checkMemberChange(actorOf("admin"), { action: "suspend", target: target("editor") }, 1).ok).toBe(
      true,
    );
  });
  it("only an Owner changes an Owner's role or apps", () => {
    for (const action of ["change_role", "change_scope"] as const) {
      expect(
        checkMemberChange(
          actorOf("admin"),
          { action, target: target("owner"), newRole: roleOf("viewer") },
          owners,
        ),
      ).toMatchObject({ ok: false, message: RBAC_MESSAGES.onlyOwnerManagesOwners });
    }
  });
  it("nobody suspends or removes themselves", () => {
    for (const action of ["suspend", "remove"] as const) {
      expect(
        checkMemberChange(actorOf("admin", "me"), { action, target: target("admin", "me") }, owners),
      ).toMatchObject({ ok: false, message: RBAC_MESSAGES.onlyOwnerManagesOwners });
      expect(
        checkMemberChange(actorOf("editor", "me"), { action, target: target("editor", "me") }, owners),
      ).toMatchObject({ ok: false, message: RBAC_MESSAGES.noSelfRemoval });
    }
  });
  it("the only Owner cannot be demoted, suspended or removed, by anyone", () => {
    for (const actor of [actorOf("owner"), actorOf("owner", "target"), actorOf("admin")]) {
      for (const input of [
        { action: "change_role" as const, target: target("owner"), newRole: roleOf("admin") },
        { action: "suspend" as const, target: target("owner") },
        { action: "remove" as const, target: target("owner") },
      ]) {
        expect(checkMemberChange(actor, input, 1)).toMatchObject({
          ok: false,
          message: RBAC_MESSAGES.lastOwner,
        });
      }
    }
  });
  it("keeping the only Owner as Owner is not a demotion", () => {
    expect(
      checkMemberChange(
        actorOf("owner"),
        { action: "change_role", target: target("owner"), newRole: roleOf("owner") },
        1,
      ).ok,
    ).toBe(true);
  });
  it("an Admin cannot change another Admin, which would be a way to suspend them, but can change themselves", () => {
    for (const action of ["change_role", "change_scope"] as const) {
      const change = { action, target: target("admin"), newRole: roleOf("viewer") };
      expect(checkMemberChange(actorOf("admin"), change, 2)).toMatchObject({
        ok: false,
        message: RBAC_MESSAGES.onlyOwnerManagesOwners,
      });
      expect(checkMemberChange(actorOf("admin", "target"), change, 2).ok).toBe(true);
      expect(checkMemberChange(actorOf("owner"), change, 2).ok).toBe(true);
    }
  });
  it("a role change also needs the new role to be within the actor's access", () => {
    expect(
      checkMemberChange(
        actorOf("admin"),
        { action: "change_role", target: target("viewer"), newRole: roleOf("owner") },
        1,
      ),
    ).toMatchObject({ ok: false, message: RBAC_MESSAGES.roleAboveOwn });
  });
});
