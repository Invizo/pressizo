import { csrfTokenFor } from "@studio/core/auth/csrf";
import { memberPictureUrl } from "@studio/core/auth/picture";
import { privateDocCounts } from "@studio/core/docs/left";
import { listRoles } from "@studio/core/rbac/roles";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { checkAssignRole } from "@studio/core/rbac/rules";
import { listAppOptions } from "@studio/core/team/apps";
import { teamActorFrom } from "@studio/core/team/http";
import { listInvites } from "@studio/core/team/invites";
import { allowedActions, countActiveOwners, listMembers } from "@studio/core/team/members";
import { listRegistrations } from "@studio/core/team/registrations";
import { DeniedState } from "@studio/ui";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "../../../components/page-header";
import { PeopleManager } from "../../../components/people/people-manager";
import { TeamTabs } from "../../../components/people/team-tabs";
import { authDeps } from "../../../lib/auth";
import { guardPage } from "../../../lib/guard";
import { peopleText } from "../../../lib/people-text";
import { timeZone } from "../../../lib/time-zone";

export const metadata: Metadata = { title: "Team" };
export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const guard = await guardPage(["workspace.members", "workspace.roles"], "/team");
  if (!guard.ok) {
    return (
      <>
        <PageHeader title={peopleText.title} />
        <DeniedState what="the Team page" permission={guard.missing} title={peopleText.deniedTitle} />
      </>
    );
  }
  const permissions = effectivePermissions(guard.session);
  if (!permissions.includes("workspace.members")) redirect("/team/roles");
  const deps = authDeps();
  const actor = teamActorFrom(guard.session, null);
  const zone = await timeZone();
  const stamp = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: zone });
  const [members, registrations, invites, roles, apps, owners] = await Promise.all([
    listMembers(deps),
    listRegistrations(deps),
    listInvites(deps),
    listRoles(deps.db),
    listAppOptions(deps.db, guard.session.member.appScope),
    countActiveOwners(deps),
  ]);
  const scope = guard.session.member.appScope;
  const rows = members.map((m) => ({ ...m, actions: allowedActions(actor, m, owners) }));
  const ownDocs = await privateDocCounts(
    deps.db,
    rows.filter((m) => m.actions.remove).map((m) => m.id),
  );
  return (
    <>
      <PageHeader title={peopleText.title} />
      <TeamTabs current="/team" permissions={permissions} />
      <PeopleManager
        members={rows.map((m) => ({
          id: m.id,
          name: m.name,
          email: m.email,
          picture: memberPictureUrl(m.id, m.image),
          roleId: m.roleId,
          roleName: m.roleName,
          apps: m.appScope,
          status: m.status === "suspended" ? "suspended" : "active",
          lastSignIn: m.lastSignInAt ? stamp.format(m.lastSignInAt) : null,
          isSelf: m.id === guard.session.member.id,
          actions: m.actions,
          ownDocs: ownDocs.get(m.id) ?? 0,
        }))}
        registrations={registrations.map((r) => ({
          id: r.id,
          name: r.name,
          email: r.email,
          when: stamp.format(r.createdAt),
        }))}
        invites={invites.map((i) => ({
          id: i.id,
          email: i.email,
          roleName: i.roleName,
          apps: i.appScope,
          expired: i.state === "expired",
          when: stamp.format(i.expiresAt),
          invitedBy: i.invitedByName,
        }))}
        options={{
          roles: roles
            .filter((r) => checkAssignRole(actor, { key: r.builtInKey, permissions: r.permissions }).ok)
            .map((r) => ({ id: r.id, name: r.name })),
          apps: apps.map((a) => ({ slug: a.slug, name: a.name })),
          scoped: scope !== null,
        }}
        csrfToken={csrfTokenFor(guard.session.session.csrfSecret)}
      />
    </>
  );
}
