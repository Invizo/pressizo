import { and, count, desc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { apps, members, oauthGrants, roles, toolConnections } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { mayConnectTools, type ToolSettings } from "./access";
import { CODE, newCode } from "./code";
import { endGrantRow, grantIsLive } from "./grants";
import { checkApps, checkDays, checkName, checkScopes, DAY_MS, type LimitField } from "./limits";
import { cleanScopes, type ToolScope } from "./scopes";
import { UUID, type TokenDeps } from "./tokens";

/**
 * Connections: what one member's tools may do, and the code in the address they connect to. A code opens nothing by
 * itself. The sign-in for tools gives access only to the member the connection belongs to (oauth/consent.ts), and every
 * call is held to the connection's limits as they are at that moment (bearer.ts).
 */

export const MAX_AT_ONCE = 100;
export const MAX_PER_MEMBER = 20;

/** Who does something here. The session decides: their role, and which apps they can name. */
export type ConnectionActor = { session: Pick<GuardSession, "member" | "role">; ip: string | null };

export type ConnectionRow = typeof toolConnections.$inferSelect;

export type ConnectionView = {
  id: string;
  code: string;
  name: string;
  scopes: ToolScope[];
  apps: string[] | null;
  createdAt: Date;
  expiresAt: Date | null;
  state: "on" | "paused" | "ended";
  member: { id: string; name: string; email: string; roleName: string; isOwner: boolean };
  /** Who made it, when that was not the member themselves. */
  madeBy: string | null;
  createdBy: string | null;
  changedBy: string | null;
  /** The programs that signed in with it and still have access, with what the member allowed each of them. */
  clients: { name: string; scopes: ToolScope[] }[];
  lastUsedAt: Date | null;
};

export const CONNECTION_MESSAGES = {
  notFound: "That connection was not found.",
  ownersOnly: "Only an Owner can manage the connections of an Owner.",
  decided: "Somebody who manages connections decided this. Ask them to change it.",
  onlySelf: "Only the person themselves can give more to a tool that they signed in.",
  notInside: "A tool that is signed in cannot get more than its connection may do.",
  notOwn:
    "You may not create your own connection in this Studio. Somebody else who manages connections can make one for you.",
  gone: "One of these people is not an active member any more. Reload the page and choose again.",
  nobody: "Choose at least one person.",
  tooMany: `Choose at most ${MAX_AT_ONCE} people at once.`,
  full: (name: string) =>
    `${name} has ${MAX_PER_MEMBER} connections already. End one that is not needed any more.`,
  paused: "This connection is paused in the Studio. It works again when somebody resumes it there.",
} as const;

export type ConnectionFailure = {
  ok: false;
  status: 400 | 403 | 404 | 409;
  code: "invalid_input" | "forbidden" | "not_found" | "too_many";
  message: string;
  field?: LimitField | "members";
};

const now = (deps: TokenDeps): Date => (deps.now ? deps.now() : new Date());
const forbidden = (message: string): ConnectionFailure => ({
  ok: false,
  status: 403,
  code: "forbidden",
  message,
});
const notFound = (): ConnectionFailure => ({
  ok: false,
  status: 404,
  code: "not_found",
  message: CONNECTION_MESSAGES.notFound,
});

export const isManager = (session: Pick<GuardSession, "role">): boolean =>
  session.role.permissions.includes("workspace.tools");
const isOwner = (session: Pick<GuardSession, "role">): boolean =>
  session.role.permissions.includes("workspace.setup");

/** Not ended, and its end date has not passed. A paused connection is live: it only answers no calls. */
export const connectionIsLive = (at: Date) =>
  and(
    isNull(toolConnections.endedAt),
    or(isNull(toolConnections.expiresAt), gt(toolConnections.expiresAt, at)),
  );

/** Whether a member made it for themselves. Only then "who may create their own connection" decides about its calls. */
export const isSelfMade = (row: { memberId: string; createdBy: string | null }): boolean =>
  row.createdBy === row.memberId;

export type LimitsInput = { name?: unknown; scopes?: unknown; days?: unknown; apps?: unknown };

/** One connection for each of these members, every one with its own code. All of them or none. */
export async function createConnections(
  deps: TokenDeps,
  actor: ConnectionActor,
  settings: ToolSettings,
  memberIds: unknown,
  input: LimitsInput,
): Promise<{ ok: true; made: { id: string; code: string; memberId: string }[] } | ConnectionFailure> {
  const { session } = actor;
  const me = session.member.id;
  const choose = (message: string): ConnectionFailure => ({
    ok: false,
    status: 400,
    code: "invalid_input",
    message,
    field: "members",
  });
  const ids = Array.isArray(memberIds) ? [...new Set(memberIds)] : [];
  if (ids.length === 0) return choose(CONNECTION_MESSAGES.nobody);
  if (ids.length > MAX_AT_ONCE) return choose(CONNECTION_MESSAGES.tooMany);
  if (!ids.every((id): id is string => typeof id === "string" && UUID.test(id)))
    return choose(CONNECTION_MESSAGES.gone);
  if (ids.some((id) => id !== me) && !isManager(session)) return forbidden(CONNECTION_MESSAGES.decided);
  if (ids.includes(me) && !mayConnectTools(settings, session)) return forbidden(CONNECTION_MESSAGES.notOwn);

  const name = checkName(input.name, "connection");
  if (!name.ok) return name;
  const scopes = checkScopes(input.scopes, "connection");
  if (!scopes.ok) return scopes;
  const days = input.days === null || input.days === undefined ? null : checkDays(input.days);
  if (days && !days.ok) return days;
  const limit = await checkApps(deps.db, input.apps, session.member.appScope);
  if (!limit.ok) return limit;

  const at = now(deps);
  const expiresAt = days ? new Date(at.getTime() + days.value * DAY_MS) : null;
  return deps.db.transaction(async (tx) => {
    // Locked, so two requests at the same moment cannot both pass the limit per member.
    const people = await tx
      .select({ id: members.id, name: members.name, email: members.email, roleKey: roles.builtInKey })
      .from(members)
      .innerJoin(roles, eq(roles.id, members.roleId))
      .where(and(inArray(members.id, ids), eq(members.status, "active")))
      .orderBy(members.id)
      .for("update", { of: members });
    if (people.length !== ids.length) return choose(CONNECTION_MESSAGES.gone);
    if (!isOwner(session) && people.some((p) => p.id !== me && p.roleKey === "owner"))
      return forbidden(CONNECTION_MESSAGES.ownersOnly);
    const held = await tx
      .select({ memberId: toolConnections.memberId, n: count() })
      .from(toolConnections)
      .where(and(inArray(toolConnections.memberId, ids), connectionIsLive(at)))
      .groupBy(toolConnections.memberId);
    const full = held.find((h) => h.n >= MAX_PER_MEMBER);
    if (full) {
      const person = people.find((p) => p.id === full.memberId)!;
      return {
        ok: false,
        status: 409,
        code: "too_many",
        message: CONNECTION_MESSAGES.full(person.name || person.email),
        field: "members",
      };
    }
    const rows = await tx
      .insert(toolConnections)
      .values(
        people.map((p) => ({
          memberId: p.id,
          code: newCode(),
          name: name.value,
          scopes: scopes.value,
          apps: limit.value,
          expiresAt,
          createdBy: me,
          createdAt: at,
        })),
      )
      .returning();
    for (const row of rows) {
      const person = people.find((p) => p.id === row.memberId)!;
      await log(tx, actor, "tools.connection_created", row, person, {
        scopes: row.scopes,
        apps: row.apps,
        endsAt: expiresAt?.toISOString() ?? null,
      });
    }
    // In the order they were chosen, which is the order the page shows.
    return {
      ok: true,
      made: ids.map((id) => {
        const row = rows.find((r) => r.memberId === id)!;
        return { id: row.id, code: row.code, memberId: id };
      }),
    };
  });
}

/** An entry in the activity log. The code is left out: it is of no use there. */
async function log(
  tx: Pick<Db, "insert">,
  { session: { member }, ip }: ConnectionActor,
  action: string,
  row: ConnectionRow,
  person: { id: string; name: string; email: string },
  details: Record<string, unknown>,
): Promise<void> {
  await record(tx as Db, {
    action,
    memberId: member.id,
    actorEmail: member.email,
    actorName: member.name,
    ip,
    targetType: "tool_connection",
    targetId: row.id,
    targetLabel: row.name,
    details: {
      ...details,
      ...(person.id === member.id ? {} : { ofMember: person.id, member: person.name || person.email }),
    },
  });
}

/** Connections that were not ended, by member: one member's, or everyone's for a manager (`memberId` null). */
export async function listConnections(deps: TokenDeps, memberId: string | null): Promise<ConnectionView[]> {
  const at = now(deps);
  const rows = await deps.db
    .select({
      row: toolConnections,
      member: { id: members.id, name: members.name, email: members.email },
      role: { name: roles.name, key: roles.builtInKey },
    })
    .from(toolConnections)
    .innerJoin(members, eq(members.id, toolConnections.memberId))
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(
      and(isNull(toolConnections.endedAt), memberId ? eq(toolConnections.memberId, memberId) : undefined),
    )
    .orderBy(desc(toolConnections.createdAt), toolConnections.id);
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.row.id);
  const grants = await deps.db
    .select({
      connectionId: oauthGrants.connectionId,
      name: oauthGrants.clientName,
      scopes: oauthGrants.scopes,
      lastUsedAt: oauthGrants.lastUsedAt,
    })
    .from(oauthGrants)
    .where(and(inArray(oauthGrants.connectionId, ids), grantIsLive(at)))
    .orderBy(oauthGrants.createdAt);
  const makers = [...new Set(rows.flatMap(({ row }) => (row.createdBy ? [row.createdBy] : [])))];
  const names = new Map(
    makers.length === 0
      ? []
      : (
          await deps.db
            .select({ id: members.id, name: members.name, email: members.email })
            .from(members)
            .where(inArray(members.id, makers))
        ).map((m) => [m.id, m.name || m.email]),
  );
  return rows.map(({ row, member, role }) => {
    const own = grants.filter((g) => g.connectionId === row.id);
    const used = own.flatMap((g) => (g.lastUsedAt ? [g.lastUsedAt.getTime()] : []));
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      scopes: cleanScopes(row.scopes),
      apps: row.apps,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      state: row.expiresAt && row.expiresAt <= at ? "ended" : row.pausedAt ? "paused" : "on",
      member: { ...member, roleName: role.name, isOwner: role.key === "owner" },
      madeBy: isSelfMade(row) || !row.createdBy ? null : (names.get(row.createdBy) ?? null),
      createdBy: row.createdBy,
      changedBy: row.changedBy,
      clients: own.map((g) => ({ name: g.name, scopes: cleanScopes(g.scopes) })),
      lastUsedAt: used.length > 0 ? new Date(Math.max(...used)) : null,
    };
  });
}

type Rights = { change: true; end: true } | { change: false; end: boolean; why: string };

/**
 * What someone may do with a connection. A manager changes everyone's except an Owner's. Their own connection is
 * different: nobody undoes for themselves what somebody else decided about them, an Owner aside.
 */
export function rightsOver(
  session: Pick<GuardSession, "member" | "role">,
  settings: ToolSettings,
  connection: { memberId: string; createdBy: string | null; changedBy: string | null; ofOwner: boolean },
): Rights | null {
  const me = session.member.id;
  if (connection.memberId !== me) {
    if (!isManager(session)) return null;
    return connection.ofOwner && !isOwner(session)
      ? { change: false, end: false, why: CONNECTION_MESSAGES.ownersOnly }
      : { change: true, end: true };
  }
  if (isOwner(session)) return { change: true, end: true };
  if (connection.createdBy !== me || (connection.changedBy !== null && connection.changedBy !== me))
    return { change: false, end: true, why: CONNECTION_MESSAGES.decided };
  return mayConnectTools(settings, session)
    ? { change: true, end: true }
    : { change: false, end: true, why: CONNECTION_MESSAGES.notOwn };
}

type Found = {
  row: ConnectionRow;
  person: { id: string; name: string; email: string };
  rights: Rights;
};

async function findFor(
  tx: Pick<Db, "select">,
  actor: ConnectionActor,
  settings: ToolSettings,
  id: string,
): Promise<Found | null> {
  if (!UUID.test(id)) return null;
  const [found] = await tx
    .select({
      row: toolConnections,
      person: { id: members.id, name: members.name, email: members.email },
      roleKey: roles.builtInKey,
    })
    .from(toolConnections)
    .innerJoin(members, eq(members.id, toolConnections.memberId))
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(and(eq(toolConnections.id, id), isNull(toolConnections.endedAt)))
    .for("update", { of: toolConnections });
  if (!found) return null;
  const rights = rightsOver(actor.session, settings, { ...found.row, ofOwner: found.roleKey === "owner" });
  return rights && { row: found.row, person: found.person, rights };
}

/** `signedIn` names the scopes that the tools which are signed in get as well, without asking the member again. */
export type ConnectionChange = LimitsInput & { paused?: unknown; signedIn?: unknown };

/**
 * Changes what was sent and leaves the rest. Applies to the next call of every tool that uses the connection. A tool
 * never gets more by that alone: its member allows it, on the sign-in page or here with `signedIn`.
 */
export async function changeConnection(
  deps: TokenDeps,
  actor: ConnectionActor,
  settings: ToolSettings,
  id: string,
  input: ConnectionChange,
): Promise<{ ok: true } | ConnectionFailure> {
  const at = now(deps);
  const set: Partial<typeof toolConnections.$inferInsert> = {};
  if (input.name !== undefined) {
    const name = checkName(input.name, "connection");
    if (!name.ok) return name;
    set.name = name.value;
  }
  if (input.scopes !== undefined) {
    const scopes = checkScopes(input.scopes, "connection");
    if (!scopes.ok) return scopes;
    set.scopes = scopes.value;
  }
  if (input.days !== undefined) {
    const days = input.days === null ? null : checkDays(input.days);
    if (days && !days.ok) return days;
    set.expiresAt = days ? new Date(at.getTime() + days.value * DAY_MS) : null;
  }
  return deps.db.transaction(async (tx) => {
    const found = await findFor(tx, actor, settings, id);
    if (!found) return notFound();
    const { row, person, rights } = found;
    if (!rights.change) return forbidden(rights.why);
    if (input.apps !== undefined) {
      const { appScope } = actor.session.member;
      // Apps the connection had already may stay, also when the person who changes it cannot reach them.
      const reach = appScope && [...new Set([...appScope, ...(row.apps ?? [])])];
      const limit = await checkApps(tx, input.apps, reach);
      if (!limit.ok) return limit;
      set.apps = limit.value;
    }
    if (input.signedIn !== undefined && person.id !== actor.session.member.id)
      return forbidden(CONNECTION_MESSAGES.onlySelf);
    const more = input.signedIn === undefined ? [] : cleanScopes(asList(input.signedIn));
    const allowed = cleanScopes(set.scopes ?? row.scopes);
    if (more.length !== asList(input.signedIn ?? []).length || !more.every((s) => allowed.includes(s)))
      return {
        ok: false,
        status: 400,
        code: "invalid_input",
        message: CONNECTION_MESSAGES.notInside,
        field: "scopes",
      };
    const pause = typeof input.paused === "boolean" && input.paused !== (row.pausedAt !== null);
    if (pause) set.pausedAt = input.paused ? at : null;
    const fields = ["name", "scopes", "apps", "expiresAt"] as const;
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const changed = fields.filter((f) => f in set && !same(set[f], row[f]));
    if (more.length > 0) await giveMore(tx, actor, row, more, at);
    if (changed.length === 0 && !pause) return { ok: true };
    const [after] = await tx
      .update(toolConnections)
      .set({ ...set, changedBy: actor.session.member.id })
      .where(eq(toolConnections.id, row.id))
      .returning();
    if (changed.length > 0)
      await log(tx, actor, "tools.connection_changed", after!, person, {
        before: Object.fromEntries(changed.map((f) => [f, row[f]])),
        after: Object.fromEntries(changed.map((f) => [f, after![f]])),
      });
    if (pause)
      await log(
        tx,
        actor,
        input.paused ? "tools.connection_paused" : "tools.connection_resumed",
        after!,
        person,
        {},
      );
    return { ok: true };
  });
}

/** Anything that is no list becomes one that no scope matches, so it is refused like an unknown scope. */
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);

/** The member allows the tools that are signed in with their connection to do more, from the next call on. */
async function giveMore(
  tx: Pick<Db, "select" | "update" | "insert">,
  { session: { member }, ip }: ConnectionActor,
  connection: ConnectionRow,
  more: readonly ToolScope[],
  at: Date,
): Promise<void> {
  const live = await tx
    .select({ id: oauthGrants.id, name: oauthGrants.clientName, scopes: oauthGrants.scopes })
    .from(oauthGrants)
    .where(
      and(eq(oauthGrants.connectionId, connection.id), eq(oauthGrants.memberId, member.id), grantIsLive(at)),
    )
    .orderBy(oauthGrants.id)
    .for("update");
  for (const grant of live) {
    const given = more.filter((scope) => !grant.scopes.includes(scope));
    if (given.length === 0) continue;
    await tx
      .update(oauthGrants)
      .set({ scopes: cleanScopes([...grant.scopes, ...given]) })
      .where(eq(oauthGrants.id, grant.id));
    await record(tx as Db, {
      action: "tools.app_given_more",
      memberId: member.id,
      actorEmail: member.email,
      actorName: member.name,
      ip,
      targetType: "connected_app",
      targetId: grant.id,
      targetLabel: grant.name,
      details: { scopes: given, connection: connection.name },
    });
  }
}

/** Ends a connection and the access of every tool that uses it. It cannot be brought back. */
export async function endConnection(
  deps: TokenDeps,
  actor: ConnectionActor,
  settings: ToolSettings,
  id: string,
): Promise<{ ok: true } | ConnectionFailure> {
  const at = now(deps);
  return deps.db.transaction(async (tx) => {
    const found = await findFor(tx, actor, settings, id);
    if (!found) return notFound();
    const { row, person, rights } = found;
    if (!rights.end) return forbidden("why" in rights ? rights.why : CONNECTION_MESSAGES.ownersOnly);
    await tx.update(toolConnections).set({ endedAt: at }).where(eq(toolConnections.id, row.id));
    const live = await tx
      .select({ id: oauthGrants.id })
      .from(oauthGrants)
      .where(and(eq(oauthGrants.connectionId, row.id), isNull(oauthGrants.endedAt)));
    const reason = person.id === actor.session.member.id ? "member" : "owner";
    for (const grant of live) await endGrantRow(tx, grant.id, reason, at);
    await log(tx, actor, "tools.connection_ended", row, person, {});
    return { ok: true };
  });
}

/** The connection behind a code, while it can still be used. */
export async function connectionByCode(
  db: Pick<Db, "select">,
  code: string,
  at: Date,
): Promise<ConnectionRow | null> {
  if (!CODE.test(code)) return null;
  const [row] = await db
    .select()
    .from(toolConnections)
    .where(and(eq(toolConnections.code, code), connectionIsLive(at)));
  return row ?? null;
}

/** The names of a connection's apps, for the page that asks the member. null means all of theirs. */
export async function appNames(db: Pick<Db, "select">, slugs: string[] | null): Promise<string[] | null> {
  if (!slugs) return null;
  const known = await db
    .select({ slug: apps.slug, name: apps.name })
    .from(apps)
    .where(inArray(apps.slug, slugs));
  return slugs.map((slug) => known.find((a) => a.slug === slug)?.name ?? slug);
}
