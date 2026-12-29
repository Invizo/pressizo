import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { record } from "../activity/record";
import { knownApps, lockApp } from "../apps/lock";
import type { Db } from "../db/client";
import { apps, projects, projectStates, taskEvents, tasks } from "../db/schema";
import { isUuid } from "../docs/schema";
import { currentVia } from "../logging/context";
import type { GuardSession } from "../rbac/authorize";
import { mayChangeProject, mayManageProjects, mayWorkOnTasks, myProjects, projectReaches } from "./access";
import {
  fail,
  projectNotFound,
  WORK_LIMITS,
  WORK_MESSAGES,
  workForbidden,
  type WorkFailure,
} from "./messages";
import { landing, STATE_LIMITS, STATE_SETS, type StateSet } from "./states";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type SaveOptions = { ip?: string | null; now?: Date };

export type State = { id: string; name: string; done: boolean };
export type Project = {
  id: string;
  name: string;
  app: { slug: string; name: string } | null;
  archived: boolean;
  revision: number;
  states: State[];
  /** false: only somebody who works on all apps may rename it, change its states or archive it. */
  changeable: boolean;
};
export type ProjectLine = Omit<Project, "states" | "changeable"> & {
  tasks: number;
  done: number;
  late: number;
  /** The open task that is due first and waits for no other. */
  next: { id: string; name: string; dueOn: string } | null;
};

const COLUMNS = {
  id: projects.id,
  name: projects.name,
  appSlug: projects.appSlug,
  appName: apps.name,
  archivedAt: projects.archivedAt,
  revision: projects.revision,
};
type Row = {
  id: string;
  name: string;
  appSlug: string | null;
  appName: string | null;
  archivedAt: Date | null;
  revision: number;
};
const shown = ({ appSlug, appName, archivedAt, ...row }: Row) => ({
  ...row,
  app: appSlug === null ? null : { slug: appSlug, name: appName ?? appSlug },
  archived: archivedAt !== null,
});

/** The projects a member may open, by name. */
export async function listProjects(
  db: Db,
  session: GuardSession,
  today: string,
  { archived = false }: { archived?: boolean } = {},
): Promise<ProjectLine[]> {
  if (!mayWorkOnTasks(session)) return [];
  const rows = await db
    .select(COLUMNS)
    .from(projects)
    .leftJoin(apps, eq(apps.slug, projects.appSlug))
    .where(and(myProjects(session), archived ? isNotNull(projects.archivedAt) : isNull(projects.archivedAt)))
    .orderBy(asc(sql`lower(${projects.name})`), asc(projects.id));
  if (rows.length === 0) return [];
  const mine = and(
    inArray(
      tasks.projectId,
      rows.map((r) => r.id),
    ),
    isNull(tasks.deletedAt),
    myProjects(session),
  );
  const open = sql`${tasks.doneAt} is null`;
  const counts = await db
    .select({
      id: projects.id,
      tasks: sql<number>`count(*)::int`,
      done: sql<number>`count(${tasks.doneAt})::int`,
      late: sql<number>`count(*) filter (where ${open} and ${tasks.dueOn} < ${today})::int`,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(mine)
    .groupBy(projects.id);
  const next = await db
    .selectDistinctOn([tasks.projectId], {
      projectId: tasks.projectId,
      id: tasks.id,
      name: tasks.name,
      dueOn: sql<string>`${tasks.dueOn}`,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(mine, open, isNotNull(tasks.dueOn), sql`not ${stillWaits}`))
    .orderBy(tasks.projectId, asc(tasks.dueOn), asc(tasks.createdAt), asc(tasks.id));
  const byId = new Map(counts.map((c) => [c.id, c]));
  const nextOf = new Map(next.map(({ projectId, ...task }) => [projectId, task]));
  return rows.map((row) => {
    const { tasks: all = 0, done = 0, late = 0 } = byId.get(row.id) ?? {};
    return { ...shown(row), tasks: all, done, late, next: nextOf.get(row.id) ?? null };
  });
}

/** Whether the task it waits for is still open. For queries that read `tasks`. */
export const stillWaits = sql<boolean>`exists (select 1 from tasks w where w.id = ${tasks}.waits_for and w.deleted_at is null and w.done_at is null)`;

export async function statesOf(db: Pick<Db, "select">, projectId: string): Promise<State[]> {
  return db
    .select({ id: projectStates.id, name: projectStates.name, done: projectStates.done })
    .from(projectStates)
    .where(eq(projectStates.projectId, projectId))
    .orderBy(asc(projectStates.position));
}

export async function getProject(db: Db, session: GuardSession, id: string): Promise<Project | null> {
  if (!mayWorkOnTasks(session) || !isUuid(id)) return null;
  const [row] = await db
    .select({ ...COLUMNS, createdBy: projects.createdBy })
    .from(projects)
    .leftJoin(apps, eq(apps.slug, projects.appSlug))
    .where(and(eq(projects.id, id), myProjects(session)));
  if (!row) return null;
  const { createdBy, ...project } = row;
  return {
    ...shown(project),
    states: await statesOf(db, id),
    changeable: mayChangeProject(session, { appSlug: project.appSlug, createdBy }),
  };
}

/** The project for a change: "share" for one in its tasks, "update" when nobody else may change anything in it. */
export async function heldProject(
  tx: Tx,
  session: GuardSession,
  id: string,
  strength: "share" | "update",
): Promise<typeof projects.$inferSelect | null> {
  if (!mayWorkOnTasks(session) || !isUuid(id)) return null;
  const [row] = await tx
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), myProjects(session)))
    .for(strength);
  return row ?? null;
}

const cleanName = (name: string) => name.trim().replace(/\s+/g, " ");

/** The states as they are stored, or why they are refused. The last one is the one for what is done. */
function cleanStates<T extends { name: string }>(
  states: readonly T[],
): { ok: true; states: T[] } | WorkFailure {
  if (states.length < STATE_LIMITS.least || states.length > STATE_LIMITS.most)
    return fail(400, "state_count", WORK_MESSAGES.stateCount);
  const seen = new Set<string>();
  const clean: T[] = [];
  for (const state of states) {
    const name = cleanName(state.name);
    if (!name) return fail(400, "state_name", WORK_MESSAGES.stateName);
    if (name.length > STATE_LIMITS.name) return fail(400, "state_name_long", WORK_MESSAGES.stateNameLong);
    if (seen.has(name.toLowerCase())) return fail(400, "state_twice", WORK_MESSAGES.stateTwice(name));
    seen.add(name.toLowerCase());
    clean.push({ ...state, name });
  }
  return { ok: true, states: clean };
}

async function checked(
  db: Pick<Db, "select">,
  session: GuardSession,
  input: { name?: string | undefined; appSlug?: string | null | undefined },
): Promise<{ name?: string; appSlug?: string | null } | WorkFailure> {
  const name = input.name === undefined ? undefined : cleanName(input.name);
  if (name === "") return fail(400, "name_needed", WORK_MESSAGES.projectName);
  if (name && name.length > WORK_LIMITS.name) return fail(400, "name_long", WORK_MESSAGES.nameLong);
  const appSlug = input.appSlug === undefined ? undefined : input.appSlug || null;
  if (appSlug && (!projectReaches(session, appSlug) || (await knownApps(db, [appSlug])).length === 0))
    return fail(404, "app_not_found", WORK_MESSAGES.appNotFound);
  return { ...(name !== undefined && { name }), ...(appSlug !== undefined && { appSlug }) };
}

const log = (tx: Tx, session: GuardSession, action: string, project: LoggedProject, options: SaveOptions) =>
  record(tx, {
    action,
    memberId: session.member.id,
    actorEmail: session.member.email,
    actorName: session.member.name,
    ip: options.ip ?? null,
    targetType: "project",
    targetId: project.id,
    targetLabel: project.name,
    appSlug: project.appSlug,
  });
type LoggedProject = { id: string; name: string; appSlug: string | null };

export type NewProject = {
  name: string;
  appSlug?: string | null | undefined;
  /** One of the sets to start from, or names of the team's own. The last one is for what is done. */
  states?: StateSet | readonly string[] | undefined;
};

export async function createProject(
  db: Db,
  session: GuardSession,
  input: NewProject,
  options: SaveOptions = {},
): Promise<{ ok: true; id: string } | WorkFailure> {
  if (!mayManageProjects(session)) return workForbidden();
  const fields = await checked(db, session, input);
  if ("ok" in fields) return fields;
  const names =
    typeof input.states === "string" ? STATE_SETS[input.states] : (input.states ?? STATE_SETS.simple);
  const read = cleanStates(names.map((name) => ({ name })));
  if (!read.ok) return read;
  const { name, appSlug = null } = fields as { name: string; appSlug?: string | null };
  return db.transaction(async (tx) => {
    if (appSlug && !(await lockApp(tx, appSlug)))
      return fail(404, "app_not_found", WORK_MESSAGES.appNotFound);
    const [made] = await tx
      .insert(projects)
      .values({ name, appSlug, createdBy: session.member.id })
      .returning({ id: projects.id });
    const { id } = made!;
    const last = read.states.length - 1;
    await tx
      .insert(projectStates)
      .values(read.states.map((s, i) => ({ projectId: id, name: s.name, position: i, done: i === last })));
    await log(tx, session, "project.created", { id, name, appSlug }, options);
    return { ok: true as const, id };
  });
}

export type ProjectChange = {
  name?: string | undefined;
  appSlug?: string | null | undefined;
  /** All states in their new order: those that stay with their number, new ones without. */
  states?: readonly { id?: string | null | undefined; name: string }[] | undefined;
  /** From reading the project. A change made to an older one is refused. */
  revision: number;
};

export async function updateProject(
  db: Db,
  session: GuardSession,
  id: string,
  change: ProjectChange,
  options: SaveOptions = {},
): Promise<{ ok: true; revision: number } | WorkFailure> {
  if (!mayManageProjects(session)) return workForbidden();
  const fields = await checked(db, session, change);
  if ("ok" in fields) return fields;
  const read = change.states ? cleanStates(change.states) : null;
  if (read && !read.ok) return read;
  return db.transaction(async (tx) => {
    const project = await heldProject(tx, session, id, "update");
    if (!project) return projectNotFound();
    if (!mayChangeProject(session, project)) return fail(403, "whole_team", WORK_MESSAGES.wholeTeam);
    if (project.revision !== change.revision) return fail(409, "changed", WORK_MESSAGES.projectChanged);
    if (fields.appSlug && fields.appSlug !== project.appSlug && !(await lockApp(tx, fields.appSlug)))
      return fail(404, "app_not_found", WORK_MESSAGES.appNotFound);
    if (read) {
      const refused = await saveStates(tx, session, id, read.states, options.now ?? new Date());
      if (refused) return refused;
    }
    const revision = project.revision + 1;
    await tx
      .update(projects)
      .set({ ...fields, revision, updatedAt: options.now ?? new Date() })
      .where(eq(projects.id, id));
    await log(tx, session, "project.changed", { ...project, ...fields }, options);
    return { ok: true as const, revision };
  });
}

async function saveStates(
  tx: Tx,
  session: GuardSession,
  projectId: string,
  wanted: readonly { id?: string | null | undefined; name: string }[],
  now: Date,
): Promise<WorkFailure | null> {
  const before = await statesOf(tx, projectId);
  const known = new Map(before.map((s) => [s.id, s]));
  const stay = wanted.flatMap((s) => (s.id ? [s.id] : []));
  if (stay.some((id) => !known.has(id)) || new Set(stay).size < stay.length)
    return fail(400, "state_unknown", WORK_MESSAGES.stateUnknown);
  if (wanted.at(-1)!.id !== before.find((s) => s.done)!.id)
    return fail(400, "done_last", WORK_MESSAGES.doneLast);
  const kept: string[] = [];
  for (const [position, state] of wanted.entries()) {
    if (state.id) {
      await tx
        .update(projectStates)
        .set({ name: state.name, position })
        .where(eq(projectStates.id, state.id));
      kept.push(state.id);
    } else {
      const [made] = await tx
        .insert(projectStates)
        .values({ projectId, name: state.name, position })
        .returning({ id: projectStates.id });
      kept.push(made!.id);
    }
  }
  const order = before.map((s) => s.id);
  for (const { id, name } of before.filter((s) => !kept.includes(s.id))) {
    const to = landing(order, kept, id);
    // Deleted tasks move too, so they have a state when they are brought back.
    const moved = await tx
      .update(tasks)
      .set({ stateId: to, revision: sql`${tasks.revision} + 1`, updatedAt: now })
      .where(eq(tasks.stateId, id))
      .returning({ id: tasks.id });
    const after = wanted[kept.indexOf(to)]!.name;
    if (moved.length > 0)
      await tx.insert(taskEvents).values(
        moved.map((t) => ({
          taskId: t.id,
          memberId: session.member.id,
          kind: "state" as const,
          before: name,
          after,
          via: currentVia()?.name ?? null,
          createdAt: now,
        })),
      );
    await tx.delete(projectStates).where(eq(projectStates.id, id));
  }
  return null;
}

/** Puts a project away, or brings it back. Its tasks keep everything and leave the lists of their people meanwhile. */
export async function archiveProject(
  db: Db,
  session: GuardSession,
  id: string,
  archived: boolean,
  options: SaveOptions = {},
): Promise<{ ok: true } | WorkFailure> {
  if (!mayManageProjects(session)) return workForbidden();
  return db.transaction(async (tx) => {
    const project = await heldProject(tx, session, id, "update");
    if (!project) return projectNotFound();
    if (!mayChangeProject(session, project)) return fail(403, "whole_team", WORK_MESSAGES.wholeTeam);
    if ((project.archivedAt !== null) === archived) return { ok: true as const };
    const now = options.now ?? new Date();
    await tx
      .update(projects)
      .set({ archivedAt: archived ? now : null, updatedAt: now })
      .where(eq(projects.id, id));
    await log(tx, session, archived ? "project.archived" : "project.unarchived", project, options);
    return { ok: true as const };
  });
}
