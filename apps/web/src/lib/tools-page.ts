import { reachableScopes } from "@studio/api/reach";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import type { ResolvedSession } from "@studio/core/auth/sessions";
import { db } from "@studio/core/db/client";
import { apps as appsTable } from "@studio/core/db/schema";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { mayConnectTools, readToolSettings } from "@studio/core/tools/access";
import type { GrantView } from "@studio/core/tools/grants";
import { listToolPeople, type ToolPerson } from "@studio/core/tools/people";
import type { TokenView } from "@studio/core/tools/tokens";
import type { ToolRowView } from "../components/tools/connected-apps";
import type { Person } from "../components/tools/people-picker";
import { onlyApp } from "./chosen-app";
import { workspaceZone } from "./time-zone";
import { toolsText as t } from "./tools-text";

const personOf = (p: ToolPerson): Person => ({
  id: p.id,
  name: p.name,
  email: p.email,
  roleId: p.role.id,
  roleName: p.role.name,
  isOwner: p.role.isOwner,
  scopes: reachableScopes(p.role.permissions),
  apps: p.appScope,
});

/**
 * What the pages MCP and API, Scripts both need: the rules for tools, whose tools the member sees, and which of them
 * reach the app chosen in the sidebar. "workspace.tools" shows everyone's. While an Owner previews another role, it is
 * what that role would see.
 */
export async function toolsPage(session: ResolvedSession, appInAddress: string | undefined) {
  const seen = { member: session.member, role: session.preview ?? session.role };
  const permissions = effectivePermissions(session);
  const isOwner = permissions.includes("workspace.setup");
  const manages = permissions.includes("workspace.tools");
  const [{ zone }, settings, allApps, everyone] = await Promise.all([
    workspaceZone(),
    readToolSettings(db()),
    db()
      .select({
        slug: appsTable.slug,
        name: appsTable.name,
        inSite: appsTable.inSite,
        removedAt: appsTable.removedAt,
      })
      .from(appsTable),
    manages || isOwner ? listToolPeople(db()) : [],
  ]);
  const names = new Map(allApps.map((a) => [a.slug, a.name]));
  const appNames = (slugs: readonly string[]) => slugs.map((slug) => names.get(slug) ?? slug).join(", ");
  const scope = session.member.appScope;
  const reachable = allApps
    .filter((a) => !a.removedAt && (!scope || scope.includes(a.slug)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const only = await onlyApp(
    appInAddress,
    // The apps of the switcher.
    reachable.filter((a) => a.inSite),
  );
  const me: Person = {
    id: session.member.id,
    name: session.member.name,
    email: session.member.email,
    roleId: seen.role.id,
    roleName: seen.role.name,
    isOwner,
    scopes: reachableScopes(permissions),
    apps: scope,
  };
  const people = everyone.map(personOf);
  /** What has no limit of its own still ends at the apps of its member. */
  const reachesOnly = ({ apps, member }: { apps?: readonly string[] | null; member: { id: string } }) =>
    !only ||
    [apps, member.id === me.id ? scope : people.find((p) => p.id === member.id)?.apps].every(
      (limit) => !limit || limit.includes(only.slug),
    );

  const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: zone });
  const stamp = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: zone });
  const used = (at: Date | null) => (at ? t.lastUsed(stamp.format(at)) : t.neverUsed);
  const memberOf = (m: { id: string; name: string; email: string }) =>
    m.id === session.member.id ? null : m.name || m.email;

  const appRow = (g: GrantView): ToolRowView => ({
    id: g.id,
    kind: "app",
    name: g.clientName,
    scopes: g.scopes,
    origin: g.site ? t.from(g.site) : null,
    dates: t.connectedOn(day.format(g.createdAt)),
    lastUsed: used(g.lastUsedAt),
    limit: null,
    ended: false,
    member: memberOf(g.member),
    mayEnd: isOwner || !g.member.isOwner || g.member.id === me.id,
  });
  const tokenRow = (k: TokenView): ToolRowView => ({
    id: k.id,
    kind: "token",
    name: k.name,
    scopes: k.scopes,
    origin: t.tokenMark(k.lastFour),
    dates: k.ended ? t.endedOn(day.format(k.expiresAt)) : t.endsOn(day.format(k.expiresAt)),
    lastUsed: used(k.lastUsedAt),
    limit: k.apps ? t.onlyApps(appNames(k.apps)) : null,
    ended: k.ended,
    member: memberOf(k.member),
    mayEnd: isOwner || !k.member.isOwner || k.member.id === me.id,
  });

  return {
    seen,
    isOwner,
    manages,
    settings,
    mayConnect: mayConnectTools(settings, seen),
    /** Whose tools to read: null for everyone's. */
    whose: manages ? null : session.member.id,
    me,
    people,
    only,
    reachesOnly,
    appNames,
    day,
    stamp,
    appRow,
    tokenRow,
    /** What every form and list on these pages is given. */
    shared: {
      apps: reachable.map(({ slug, name }) => ({ slug, name })),
      timeZone: zone,
      readOnly: settings.readOnly,
      publishing: settings.publishing,
      csrfToken: csrfTokenFor(session.session.csrfSecret),
    },
  };
}
