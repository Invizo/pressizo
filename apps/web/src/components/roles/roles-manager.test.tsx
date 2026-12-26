import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@studio/ui";
import { LOCKED_PERMISSIONS, PERMISSION_GROUPS } from "@studio/core/rbac/permissions";
import { RolesManager, type RoleRowView } from "./roles-manager";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, refresh: () => {} }) }));

const groups = PERMISSION_GROUPS.map((g) => ({
  label: g.label,
  permissions: g.permissions.map((p) => ({ key: p.key, label: p.label, description: p.description })),
}));
const all = groups.flatMap((g) => g.permissions.map((p) => p.key));
const role = (over: Partial<RoleRowView> & Pick<RoleRowView, "id" | "name">): RoleRowView => ({
  fixed: false,
  starting: false,
  permissions: [],
  appScope: null,
  memberCount: 0,
  ...over,
});

const html = renderToStaticMarkup(
  <ToastProvider>
    <RolesManager
      csrfToken="t"
      groups={groups}
      locked={LOCKED_PERMISSIONS}
      apps={[
        { slug: "gridora", name: "Gridora" },
        { slug: "fraudguard", name: "FraudGuard" },
      ]}
      roles={[
        role({ id: "o", name: "Owner", fixed: true, permissions: all, memberCount: 1 }),
        role({
          id: "w",
          name: "Writer",
          starting: true,
          permissions: ["blog.view", "ai.use"],
          memberCount: 2,
        }),
        role({ id: "r", name: "Reviewer", appScope: ["gridora"] }),
      ]}
    />
  </ToastProvider>,
);
const card = (name: string) => {
  const start = html.indexOf(`>${name}</h2>`);
  const next = html.indexOf("<h2", start + 1);
  return html.slice(start, next === -1 ? undefined : next);
};

describe("Roles page", () => {
  it("counts the people who hold the Owner role", () => {
    expect(card("Owner")).toContain("1 person");
  });
  it("makes Owner fixed: no edit or delete, with the reason", () => {
    const owner = card("Owner");
    expect(owner).toContain("Fixed");
    expect(owner).toContain("The Owner role always has full access.");
    expect(owner).not.toContain("Edit role");
    expect(owner).not.toContain("Delete role");
  });
  it("lets every other role be edited and deleted, starting roles included", () => {
    for (const name of ["Writer", "Reviewer"]) {
      expect(card(name), name).toContain("Edit role");
      expect(card(name), name).toContain("Delete role");
    }
    expect(card("Writer")).toContain("Starting role");
    expect(card("Reviewer")).toContain("Custom");
  });
  it("shows the app scope of each role", () => {
    expect(card("Writer")).toContain("Reaches all apps.");
    expect(card("Reviewer")).toContain("Limited to Gridora.");
  });
  it("marks Set up connections as Owner only on roles that lack it, and lists the AI permission", () => {
    expect(card("Writer")).toContain(">Owner only<");
    expect(card("Writer")).toContain("Use AI writing help");
    expect(card("Owner")).not.toContain(">Owner only<");
  });
  it("does not say roles are built in or fixed apart from Owner", () => {
    expect(html).not.toContain("Built-in");
    expect(html).not.toContain("can&#x27;t be changed or deleted");
  });
});
