import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PERMISSION_GROUPS, BUILT_IN_ROLES, LOCKED_PERMISSIONS } from "@studio/core/rbac/permissions";
import { RolesManager, type PermissionGroupView } from "./roles-manager";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, refresh: () => {} }) }));
vi.mock("@studio/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@studio/ui")>()),
  useToast: () => ({ show: () => {} }),
}));

const groups: PermissionGroupView[] = PERMISSION_GROUPS.map((g) => ({
  label: g.label,
  permissions: g.permissions.map((p) => ({ key: p.key, label: p.label, description: p.description })),
}));

describe("Roles page", () => {
  const html = renderToStaticMarkup(
    <RolesManager
      csrfToken="t"
      groups={groups}
      locked={LOCKED_PERMISSIONS}
      apps={[]}
      roles={BUILT_IN_ROLES.map((r, i) => ({
        id: String(i),
        name: r.name,
        fixed: r.key === "owner",
        starting: r.key !== "owner",
        appScope: null,
        permissions: [...r.permissions],
        memberCount: 0,
      }))}
    />,
  );

  it("lists 'Use AI writing help' with its plain description", () => {
    expect(html).toContain("Use AI writing help");
    expect(html).toContain("a draft, a rewrite or a shorter version of text they are writing");
  });

  it("shows it as allowed for Writer and not for Viewer", () => {
    const section = (name: string) => {
      const at = html.indexOf(name);
      return html.slice(at, html.indexOf("Use AI writing help", at) + 400);
    };
    expect(section("Writer")).toContain("Use AI writing help");
    expect(BUILT_IN_ROLES.find((r) => r.key === "viewer")!.permissions).not.toContain("ai.use");
    expect(BUILT_IN_ROLES.find((r) => r.key === "writer")!.permissions).toContain("ai.use");
  });
});
