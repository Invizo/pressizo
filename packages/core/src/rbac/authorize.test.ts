import { describe, expect, it } from "vitest";
import { authorize, effectivePermissions, isReadPermission, type GuardSession } from "./authorize";
import { BUILT_IN_ROLES, PERMISSIONS, type BuiltInRoleKey } from "./permissions";

function sessionFor(
  roleKey: BuiltInRoleKey,
  appScope: string[] | null = null,
  previewKey?: BuiltInRoleKey,
): GuardSession {
  const role = BUILT_IN_ROLES.find((r) => r.key === roleKey)!;
  const preview = previewKey ? BUILT_IN_ROLES.find((r) => r.key === previewKey)! : null;
  return {
    member: { id: "m1", email: "you@example.com", name: "You", appScope },
    role: { id: roleKey, key: role.key, name: role.name, permissions: [...role.permissions] },
    preview: preview
      ? { id: preview.key, key: preview.key, name: preview.name, permissions: [...preview.permissions] }
      : null,
  };
}

describe("authorize: every built-in role against every permission", () => {
  for (const role of BUILT_IN_ROLES) {
    for (const permission of PERMISSIONS) {
      const holds = role.permissions.includes(permission);
      it(`${role.name} ${holds ? "may" : "may not"} ${permission}`, () => {
        const result = authorize(sessionFor(role.key), permission);
        expect(result.ok).toBe(holds);
        if (!result.ok) {
          expect(result.status).toBe(403);
          expect(result.code).toBe("forbidden");
        }
      });
    }
  }
});

describe("authorize: app scope", () => {
  it("all-apps members reach every app", () => {
    expect(authorize(sessionFor("writer", null), "blog.write", { app: "fraudguard" }).ok).toBe(true);
  });

  it("a scoped member reaches only their apps", () => {
    const writer = sessionFor("writer", ["gridora"]);
    expect(authorize(writer, "blog.write", { app: "gridora" }).ok).toBe(true);
    const other = authorize(writer, "blog.write", { app: "fraudguard" });
    expect(other).toMatchObject({ ok: false, status: 404, code: "not_found" });
  });

  it("a scope of no apps reaches none", () => {
    expect(authorize(sessionFor("owner", []), "blog.view", { app: "gridora" })).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it("a missing permission is 403 even for an app outside the scope, so nothing leaks about the row", () => {
    const viewer = sessionFor("viewer", ["gridora"]);
    expect(authorize(viewer, "blog.publish", { app: "fraudguard" })).toMatchObject({ status: 403 });
  });

  it("workspace-level checks (no app) ignore scope", () => {
    expect(authorize(sessionFor("admin", ["gridora"]), "workspace.members").ok).toBe(true);
  });

  it("an app slug that only looks like a scoped one does not match", () => {
    expect(authorize(sessionFor("writer", ["gridora"]), "blog.write", { app: "gridora-2" })).toMatchObject({
      status: 404,
    });
  });
});

describe("authorize: signed out", () => {
  it("answers 401 for no session", () => {
    expect(authorize(null, "blog.view")).toMatchObject({ ok: false, status: 401, code: "signed_out" });
  });
});

describe("authorize: preview is read-only and shows the previewed role", () => {
  it("uses the previewed role's permissions", () => {
    const owner = sessionFor("owner", null, "writer");
    expect(effectivePermissions(owner)).toEqual(BUILT_IN_ROLES.find((r) => r.key === "writer")!.permissions);
    expect(authorize(owner, "blog.publish", { mutation: false })).toMatchObject({ status: 403 });
    expect(authorize(owner, "blog.view").ok).toBe(true);
  });

  it("refuses every change in a preview, even one the previewed role would allow", () => {
    const owner = sessionFor("owner", null, "writer");
    const result = authorize(owner, "blog.write", { app: "gridora" });
    expect(result).toMatchObject({ ok: false, status: 403, code: "preview_read_only" });
    if (!result.ok) expect(result.message).toMatch(/Previewing as Writer/);
  });

  it("the real role can still be checked, for leaving a preview", () => {
    const owner = sessionFor("owner", null, "viewer");
    expect(authorize(owner, "workspace.roles", { mutation: true, realRole: true }).ok).toBe(true);
  });
});

describe("authorize: reads and changes", () => {
  it("treats view permissions as reads and everything else as changes", () => {
    expect(PERMISSIONS.filter(isReadPermission).sort()).toEqual(
      ["blog.view", "workspace.activity", "workspace.analytics"].sort(),
    );
  });
});
