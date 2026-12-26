import { effectivePermissions } from "@studio/core/rbac/authorize";
import { LOCKED_PERMISSIONS, PERMISSION_GROUPS } from "@studio/core/rbac/permissions";
import { listRoles } from "@studio/core/rbac/roles";
import { listAppOptions } from "@studio/core/team/apps";
import { db } from "@studio/core/db/client";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import { DeniedState } from "@studio/ui";
import type { Metadata } from "next";
import { PageHeader } from "../../../../components/page-header";
import { TeamTabs } from "../../../../components/people/team-tabs";
import { RolesManager, type PermissionGroupView } from "../../../../components/roles/roles-manager";
import { guardPage } from "../../../../lib/guard";

export const metadata: Metadata = { title: "Roles" };
export const dynamic = "force-dynamic";

const groups: PermissionGroupView[] = PERMISSION_GROUPS.map((g) => ({
  label: g.label,
  permissions: g.permissions.map((p) => ({ key: p.key, label: p.label, description: p.description })),
}));

export default async function RolesPage() {
  const guard = await guardPage(["workspace.roles"], "/team/roles");
  if (!guard.ok) {
    return (
      <>
        <PageHeader title="Roles" />
        <DeniedState what="the Roles page" permission={guard.missing} />
      </>
    );
  }
  const [roles, apps] = await Promise.all([listRoles(db()), listAppOptions(db(), null)]);
  return (
    <>
      <PageHeader title="Roles" />
      <TeamTabs current="/team/roles" permissions={effectivePermissions(guard.session)} />
      <RolesManager
        roles={roles.map((r) => ({
          id: r.id,
          name: r.name,
          fixed: r.builtInKey === "owner",
          starting: r.builtInKey !== null && r.builtInKey !== "owner",
          appScope: r.appScope,
          permissions: r.permissions,
          memberCount: r.memberCount,
        }))}
        groups={groups}
        locked={LOCKED_PERMISSIONS}
        apps={apps}
        csrfToken={csrfTokenFor(guard.session.session.csrfSecret)}
      />
    </>
  );
}
