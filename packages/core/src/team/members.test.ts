import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "../rbac/permissions";
import { allowedActions, type MemberView } from "./members";
import type { TeamActor } from "./invites";

const actor = (roleKey: string, memberId = "me"): TeamActor => ({
  memberId,
  roleKey,
  permissions: PERMISSIONS,
  email: "me@example.com",
  name: "Me",
});
const person = (roleKey: string, status: MemberView["status"] = "active", id = "them"): MemberView => ({
  id,
  name: "Them",
  email: "them@example.com",
  roleId: "r",
  roleKey,
  roleName: roleKey,
  appScope: null,
  status,
  lastSignInAt: null,
  image: null,
  createdAt: new Date(0),
});

describe("which buttons a person gets", () => {
  it("an Admin manages an Editor but not an Admin or Owner", () => {
    expect(allowedActions(actor("admin"), person("editor"), 2)).toEqual({
      suspend: true,
      restore: false,
      remove: true,
      access: true,
    });
    expect(allowedActions(actor("admin"), person("admin"), 2)).toEqual({
      suspend: false,
      restore: false,
      remove: false,
      access: false,
    });
    expect(allowedActions(actor("admin"), person("owner"), 2)).toEqual({
      suspend: false,
      restore: false,
      remove: false,
      access: false,
    });
  });
  it("a suspended person can be restored or removed, not suspended again", () => {
    expect(allowedActions(actor("admin"), person("writer", "suspended"), 1)).toEqual({
      suspend: false,
      restore: true,
      remove: true,
      access: true,
    });
  });
  it("nobody can suspend or remove themselves, and nobody the last Owner", () => {
    expect(allowedActions(actor("admin", "x"), person("admin", "active", "x"), 2)).toMatchObject({
      suspend: false,
      restore: false,
      remove: false,
    });
    expect(allowedActions(actor("owner", "x"), person("owner", "active", "x"), 1)).toMatchObject({
      suspend: false,
      restore: false,
      remove: false,
    });
    expect(allowedActions(actor("owner", "x"), person("owner", "active", "other"), 1).remove).toBe(false);
  });
  it("the last Owner has no access to change; with a second one there is", () => {
    expect(allowedActions(actor("owner", "x"), person("owner", "active", "x"), 1).access).toBe(false);
    expect(allowedActions(actor("owner", "x"), person("owner", "active", "x"), 2).access).toBe(true);
  });
  it("an Owner manages Admins and other Owners when more than one Owner is active", () => {
    expect(allowedActions(actor("owner"), person("admin"), 2).remove).toBe(true);
    expect(allowedActions(actor("owner"), person("owner"), 2).suspend).toBe(true);
  });
});
