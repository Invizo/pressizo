import { db } from "@studio/core/db/client";
import { roles as rolesTable } from "@studio/core/db/schema";
import { listConnections, rightsOver, type ConnectionView } from "@studio/core/tools/connections";
import { listGrants } from "@studio/core/tools/grants";
import type { Metadata } from "next";
import { PageHeader } from "../../../../components/page-header";
import { OlderApps, OthersTools } from "../../../../components/tools/connected-apps";
import {
  OthersConnections,
  OwnConnections,
  type ConnectionRowView,
} from "../../../../components/tools/connections";
import { OnlyApp } from "../../../../components/tools/only-app";
import { ToolSettingsForm, ToolsState } from "../../../../components/tools/settings";
import { connectionsText as c } from "../../../../lib/connections-text";
import { guardPage } from "../../../../lib/guard";
import { mcpAddress, tokenDeps } from "../../../../lib/tools";
import { toolsPage } from "../../../../lib/tools-page";
import { toolsText as t } from "../../../../lib/tools-text";

export const metadata: Metadata = { title: t.mcpTitle };
export const dynamic = "force-dynamic";

/**
 * Open to every member: whether tools are on, and their own connections. "workspace.tools" adds everyone's,
 * "workspace.setup" the setting. With an app chosen in the sidebar, the lists hold what reaches that app.
 */
export default async function McpPage({ searchParams }: { searchParams: Promise<{ app?: string }> }) {
  const { session } = await guardPage(undefined, "/developers/mcp");
  const {
    seen,
    isOwner,
    manages,
    settings,
    mayConnect,
    whose,
    me,
    people,
    only,
    reachesOnly,
    appNames,
    day,
    stamp,
    appRow,
    shared,
  } = await toolsPage(session, (await searchParams).app);
  const deps = tokenDeps();
  const [connections, grants, allRoles] = await Promise.all([
    listConnections(deps, whose),
    listGrants(deps, whose),
    manages || isOwner
      ? db().select({ id: rolesTable.id, name: rolesTable.name, key: rolesTable.builtInKey }).from(rolesTable)
      : [],
  ]);
  const shownConnections = connections.filter(reachesOnly);
  const shownGrants = grants.filter(reachesOnly);
  const hidden = connections.length + grants.length - shownConnections.length - shownGrants.length;
  const roles = allRoles
    .map((r) => ({ id: r.id, name: r.name, isOwner: r.key === "owner" }))
    .sort((a, b) => a.name.localeCompare(b.name));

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

  const rows = shownGrants.map(appRow);
  const own = rows.filter((r) => r.member === null);
  const others = rows.filter((r) => r.member !== null);

  const on = settings.access !== "off";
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
      <PageHeader title={t.mcpTitle} />
      <div className="grid gap-4">
        <p className="max-w-[80ch] text-text-2">{t.mcpIntro}</p>
        {only ? (
          <OnlyApp
            text={t.onlyApp(only.name)}
            hidden={hidden > 0 ? t.hiddenTools(hidden) : null}
            href="/developers/mcp"
          />
        ) : null}
        {isOwner ? (
          <ToolSettingsForm
            key={JSON.stringify(saved)}
            saved={saved}
            csrfToken={shared.csrfToken}
            {...selectable}
          />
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
        {own.length > 0 ? <OlderApps rows={own} csrfToken={shared.csrfToken} /> : null}
        {others.length > 0 ? (
          <OthersTools heading={t.othersAppsHeading} rows={others} csrfToken={shared.csrfToken} />
        ) : null}
      </div>
    </>
  );
}
