import { csrfTokenFor } from "@studio/core/auth/csrf";
import { config } from "@studio/core/config";
import { db } from "@studio/core/db/client";
import { apps as appsTable, roles as rolesTable } from "@studio/core/db/schema";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { reachableScopes } from "@studio/api/reach";
import { mayConnectTools, readToolSettings } from "@studio/core/tools/access";
import { listConnections, rightsOver, type ConnectionView } from "@studio/core/tools/connections";
import { listGrants, type GrantView } from "@studio/core/tools/grants";
import { listToolPeople, type ToolPerson } from "@studio/core/tools/people";
import { listAccessTokens, type TokenView } from "@studio/core/tools/tokens";
import type { Metadata } from "next";
import { PageHeader } from "../../../components/page-header";
import { OthersTools, Scripts, type ToolRowView } from "../../../components/tools/connected-apps";
import {
  OthersConnections,
  OwnConnections,
  type ConnectionRowView,
} from "../../../components/tools/connections";
import { OnlyApp } from "../../../components/tools/only-app";
import { ApiParts } from "../../../components/tools/parts";
import type { Person } from "../../../components/tools/people-picker";
import { ToolSettingsForm, ToolsState } from "../../../components/tools/settings";
import { onlyApp } from "../../../lib/chosen-app";
import { connectionsText as c } from "../../../lib/connections-text";
import { guardPage } from "../../../lib/guard";
import { mcpAddress, tokenDeps } from "../../../lib/tools";
import { toolsText as t } from "../../../lib/tools-text";
import { workspaceZone } from "../../../lib/time-zone";

export const metadata: Metadata = { title: t.title };
export const dynamic = "force-dynamic";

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
 * Open to every member: whether tools are on, their own connections and tokens. "workspace.tools" adds everyone's,
 * "workspace.setup" the setting. While an Owner previews another role, the page shows what that role would see. With an
 * app chosen in the sidebar, the lists hold what reaches that app.
 */
export default async function ApiAndMcpPage({ searchParams }: { searchParams: Promise<{ app?: string }> }) {
  const guard = await guardPage(undefined, "/api-and-mcp");
  const { session } = guard;
  const seen = { member: session.member, role: session.preview ?? session.role };
  const permissions = effectivePermissions(session);
  const isOwner = permissions.includes("workspace.setup");
  const manages = permissions.includes("workspace.tools");
  const zone = await workspaceZone();
  const deps = tokenDeps();
  const whose = manages ? null : session.member.id;
  const [settings, connections, grants, tokens, allApps, everyone, allRoles] = await Promise.all([
    readToolSettings(db()),
    listConnections(deps, whose),
    listGrants(deps, whose),
    listAccessTokens(deps, whose),
    db()
      .select({
        slug: appsTable.slug,
        name: appsTable.name,
        inSite: appsTable.inSite,
        removedAt: appsTable.removedAt,
      })
      .from(appsTable),
    manages || isOwner ? listToolPeople(db()) : [],
    manages || isOwner
      ? db().select({ id: rolesTable.id, name: rolesTable.name, key: rolesTable.builtInKey }).from(rolesTable)
      : [],
  ]);
  const mayConnect = mayConnectTools(settings, seen);
  const names = new Map(allApps.map((a) => [a.slug, a.name]));
  const appNames = (slugs: readonly string[]) => slugs.map((slug) => names.get(slug) ?? slug).join(", ");
  const scope = session.member.appScope;
  const reachable = allApps
    .filter((a) => !a.removedAt && (!scope || scope.includes(a.slug)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const ownApps = reachable.map(({ slug, name }) => ({ slug, name }));
  const only = await onlyApp(
    (await searchParams).app,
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
  const [shownConnections, shownGrants, shownTokens] = [
    connections.filter(reachesOnly),
    grants.filter(reachesOnly),
    tokens.filter(reachesOnly),
  ];
  const hidden =
    connections.length +
    grants.length +
    tokens.length -
    (shownConnections.length + shownGrants.length + shownTokens.length);
  const roles = allRoles
    .map((r) => ({ id: r.id, name: r.name, isOwner: r.key === "owner" }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: zone.zone });
  const stamp = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: zone.zone,
  });
  const used = (at: Date | null) => (at ? t.lastUsed(stamp.format(at)) : t.neverUsed);
  const memberOf = (m: { id: string; name: string; email: string }) =>
    m.id === session.member.id ? null : m.name || m.email;

  const connectionRow = (v: ConnectionView): ConnectionRowView => {
    const rights = rightsOver(seen, settings, {
      memberId: v.member.id,
      createdBy: v.createdBy,
      changedBy: v.changedBy,
      ofOwner: v.member.isOwner,
    });
    const known = people.find((p) => p.id === v.member.id);
    return {
      id: v.id,
      code: v.code,
      name: v.name,
      scopes: v.scopes,
      apps: v.apps,
      appNames: v.apps && appNames(v.apps),
      state: v.state,
      until: v.expiresAt && day.format(v.expiresAt),
      used:
        v.clients.length > 0
          ? c.usedBy(
              [...new Set(v.clients.map((tool) => tool.name))].join(", "),
              v.lastUsedAt ? c.lastUsed(stamp.format(v.lastUsedAt)) : c.neverUsed,
            )
          : c.unused,
      person:
        v.member.id === me.id
          ? me
          : (known ?? {
              // Suspended: not somebody to make one for, but what they have can still be ended.
              id: v.member.id,
              name: v.member.name,
              email: v.member.email,
              roleId: "",
              roleName: v.member.roleName,
              isOwner: v.member.isOwner,
              scopes: v.scopes,
              apps: null,
            }),
      madeBy: v.madeBy,
      // Only the person themselves can give their tools more.
      signedIn: v.member.id === me.id ? v.clients : [],
      rights: {
        change: rights?.change ?? false,
        end: rights?.end ?? false,
        why: rights && "why" in rights ? rights.why : null,
      },
    };
  };
  const connectionRows = shownConnections.map(connectionRow);
  const ownConnections = connectionRows.filter((r) => r.person.id === me.id);
  const othersConnections = connectionRows
    .filter((r) => r.person.id !== me.id)
    .sort((a, b) => (a.person.name || a.person.email).localeCompare(b.person.name || b.person.email));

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
  const rows = [...shownGrants.map(appRow), ...shownTokens.map(tokenRow)];
  const own = rows.filter((r) => r.member === null);
  const others = rows.filter((r) => r.member !== null);

  const on = settings.access !== "off";
  const csrfToken = csrfTokenFor(session.session.csrfSecret);
  const shared = {
    apps: ownApps,
    timeZone: zone.zone,
    readOnly: settings.readOnly,
    publishing: settings.publishing,
    csrfToken,
  };
  const address = mcpAddress();
  const asks = settings.readOnly ? t.tryAsks : [...t.tryAsks, t.tryWriting];
  // A manager may lead no setting that lets them have one themselves; then they are not in their own list.
  const choosable = people.filter((p) => (isOwner || !p.isOwner) && (mayConnect || p.id !== me.id));
  const create =
    on && (mayConnect || manages)
      ? {
          ...shared,
          me,
          mayOwn: mayConnect,
          manage: manages
            ? { people: choosable, roles: roles.filter((r) => isOwner || !r.isOwner), isOwner }
            : null,
          address,
          asks,
        }
      : null;
  // An Owner always may, so only the others are asked about. IDs of people and roles that are gone are left out.
  const selectable = { people: people.filter((p) => !p.isOwner), roles: roles.filter((r) => !r.isOwner) };
  const saved = {
    ...settings,
    ...(settings.access === "chosen"
      ? {
          roles: settings.roles?.filter((id) => selectable.roles.some((r) => r.id === id)) ?? [],
          members: settings.members?.filter((id) => selectable.people.some((p) => p.id === id)) ?? [],
        }
      : {}),
  };

  return (
    <>
      <PageHeader title={t.title} />
      <ApiParts current="/api-and-mcp" />
      <div className="grid gap-4">
        <p className="max-w-[80ch] text-text-2">{t.intro}</p>
        {only ? (
          <OnlyApp
            text={t.onlyApp(only.name)}
            hidden={hidden > 0 ? t.hiddenTools(hidden) : null}
            href="/api-and-mcp"
          />
        ) : null}
        {isOwner ? (
          <ToolSettingsForm key={JSON.stringify(saved)} saved={saved} csrfToken={csrfToken} {...selectable} />
        ) : (
          <ToolsState settings={settings} mayConnect={mayConnect} manages={manages} />
        )}
        {on || ownConnections.length > 0 ? (
          <OwnConnections
            rows={ownConnections}
            create={mayConnect ? create : null}
            asks={asks}
            address={address}
            only={only?.name ?? null}
            {...shared}
          />
        ) : null}
        {manages && (on || othersConnections.length > 0) ? (
          <OthersConnections
            rows={othersConnections}
            create={mayConnect ? null : create}
            address={address}
            only={only?.name ?? null}
            {...shared}
          />
        ) : null}
        {mayConnect || own.length > 0 ? (
          <Scripts
            rows={own}
            mayConnect={mayConnect}
            apiAddress={new URL("/api/v1", config().APP_URL).href}
            {...shared}
          />
        ) : null}
        {others.length > 0 ? <OthersTools rows={others} csrfToken={csrfToken} /> : null}
      </div>
    </>
  );
}
