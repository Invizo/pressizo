import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { record } from "../activity/record";
import { shortLabel } from "../activity/short-label";
import type { Db } from "../db/client";
import { media, projects, projectStates, taskEvents, taskParts, tasks } from "../db/schema";
import { isUuid } from "../docs/schema";
import { currentVia } from "../logging/context";
import { mediaInScope } from "../media/service";
import { notifyLatest } from "../notifications/notify";
import { effectivePermissions, type GuardSession } from "../rbac/authorize";
import { mayWorkOnTasks, myProjects } from "./access";
import {
  addDays,
  dayOfMonth,
  daysBetween,
  isDay,
  isPriority,
  isRepeat,
  nextDue,
  type Priority,
  type Repeat,
} from "./days";
import { taskLink } from "./link";
import {
  fail,
  projectNotFound,
  taskNotFound,
  WORK_LIMITS,
  WORK_MESSAGES,
  type WorkFailure,
} from "./messages";
import { taskPeople } from "./people";
import { heldProject, statesOf, type SaveOptions, type Tx } from "./projects";

export type TaskRow = typeof tasks.$inferSelect;
type ProjectRow = typeof projects.$inferSelect;
/** `today` is the day it is for the team. */
export type TaskOptions = SaveOptions & { today: string };

/** What a member sets on a task. */
export type TaskFields = {
  name: string;
  note: string;
  stateId: string;
  personId: string | null;
  startsOn: string | null;
  dueOn: string | null;
  priority: Priority | null;
  plannedMinutes: number | null;
  /** The task of the same project it waits for. */
  waitsFor: string | null;
  repeat: Repeat | null;
  /** From Files. */
  mediaIds: string[];
};
type Fields = { [K in keyof TaskFields]?: TaskFields[K] | undefined };

const nameOf = ({ member }: GuardSession) => member.name || member.email;

/** The task for a change that nobody else may come between, with its project. */
export async function heldTask(
  tx: Tx,
  session: GuardSession,
  id: string,
  strength: "share" | "update" = "share",
): Promise<{ task: TaskRow; project: ProjectRow } | null> {
  if (!mayWorkOnTasks(session) || !isUuid(id)) return null;
  const [found] = await tx
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(eq(tasks.id, id), myProjects(session)));
  // First the project and then the task, in every change, so no two of them wait for each other.
  const project = found && (await heldProject(tx, session, found.projectId!, strength));
  if (!project) return null;
  const [task] = await tx
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, id), eq(tasks.projectId, project.id), isNull(tasks.deletedAt)))
    .for("update");
  return task ? { task, project } : null;
}

const fieldsOf = (row: TaskRow): TaskFields => ({
  name: row.name,
  note: row.note,
  stateId: row.stateId!,
  personId: row.personId,
  startsOn: row.startsOn,
  dueOn: row.dueOn,
  priority: row.priority,
  plannedMinutes: row.plannedMinutes,
  waitsFor: row.waitsFor,
  repeat: row.repeatEvery === null ? null : { every: row.repeatEvery, unit: row.repeatUnit! },
  mediaIds: row.mediaIds,
});
const KEYS: Record<keyof TaskFields, true> = {
  name: true,
  note: true,
  stateId: true,
  personId: true,
  startsOn: true,
  dueOn: true,
  priority: true,
  plannedMinutes: true,
  waitsFor: true,
  repeat: true,
  mediaIds: true,
};
const same = (a: unknown, b: unknown) =>
  a === b || (typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b));

const cleanName = (name: string) => name.trim().replace(/\s+/g, " ");

/** The fields that are sent, cleaned, or why one is refused. `row` is the task they are for; null for a new one. */
async function checked(
  tx: Tx,
  session: GuardSession,
  project: ProjectRow,
  row: TaskRow | null,
  input: Fields,
): Promise<{ ok: true; fields: Fields } | WorkFailure> {
  const fields: Fields = Object.fromEntries(
    Object.entries(input).filter(([key, value]) => key in KEYS && value !== undefined),
  );
  const now: Fields = { ...(row ? fieldsOf(row) : {}), ...fields };
  if (fields.name !== undefined) {
    fields.name = cleanName(fields.name);
    if (!fields.name) return fail(400, "name_needed", WORK_MESSAGES.taskName);
    if (fields.name.length > WORK_LIMITS.name) return fail(400, "name_long", WORK_MESSAGES.nameLong);
  }
  if ((fields.note?.length ?? 0) > WORK_LIMITS.note) return fail(400, "note_long", WORK_MESSAGES.noteLong);
  for (const day of [fields.startsOn, fields.dueOn])
    if (day != null && !isDay(day)) return fail(400, "day_bad", WORK_MESSAGES.dayBad);
  if (now.startsOn && now.dueOn && now.startsOn > now.dueOn)
    return fail(400, "start_late", WORK_MESSAGES.startLate);
  if (fields.priority != null && !isPriority(fields.priority))
    return fail(400, "priority_bad", WORK_MESSAGES.priorityBad);
  const planned = fields.plannedMinutes;
  if (planned != null && !(Number.isInteger(planned) && planned >= 0 && planned <= WORK_LIMITS.hours * 60))
    return fail(400, "hours_bad", WORK_MESSAGES.hoursBad);
  if (planned === 0) fields.plannedMinutes = null;
  if (fields.repeat != null && !isRepeat(fields.repeat))
    return fail(400, "repeat_bad", WORK_MESSAGES.repeatBad);
  if (now.repeat && !now.dueOn) return fail(400, "repeat_needs_day", WORK_MESSAGES.repeatNeedsDay);
  if (fields.personId && fields.personId !== row?.personId) {
    const people = await taskPeople(tx, project.appSlug);
    if (!people.some((p) => p.id === fields.personId))
      return fail(400, "person_out", WORK_MESSAGES.personOut);
  }
  if (fields.mediaIds) {
    fields.mediaIds = [...new Set(fields.mediaIds)];
    if (fields.mediaIds.length > WORK_LIMITS.files) return fail(400, "files_many", WORK_MESSAGES.filesMany);
    const added = fields.mediaIds.filter((id) => !row?.mediaIds.includes(id));
    if (!(await mayUseFiles(tx, session, added))) return fail(400, "files_bad", WORK_MESSAGES.filesBad);
  }
  if (fields.waitsFor) {
    const refused = await waitRefusal(tx, project.id, row, fields.waitsFor);
    if (refused) return refused;
  }
  return { ok: true, fields };
}

async function mayUseFiles(tx: Tx, session: GuardSession, ids: readonly string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  if (!ids.every(isUuid) || !effectivePermissions(session).includes("blog.view")) return false;
  const rows = await tx
    .select({ appSlug: media.appSlug })
    .from(media)
    .where(and(inArray(media.id, [...ids]), isNull(media.deletedAt)));
  return rows.length === ids.length && rows.every((r) => mediaInScope(session, r));
}

/** Why a task may not wait for another, or null. The project is held, so no second change closes a circle meanwhile. */
async function waitRefusal(
  tx: Tx,
  projectId: string,
  row: TaskRow | null,
  waitsFor: string,
): Promise<WorkFailure | null> {
  if (waitsFor === row?.id) return fail(400, "waits_self", WORK_MESSAGES.waitsSelf);
  if (!isUuid(waitsFor)) return fail(400, "waits_gone", WORK_MESSAGES.waitsGone);
  // Deleted tasks count too, because bringing one back would close the circle later.
  const chain = await tx.execute<{ id: string; name: string; gone: boolean }>(sql`
    with recursive chain (id, name, waits_for, gone, n) as (
      select t.id, t.name, t.waits_for, t.deleted_at is not null, 1 from tasks t
        where t.id = ${waitsFor} and t.project_id = ${projectId}
      union all
      select t.id, t.name, t.waits_for, t.deleted_at is not null, c.n + 1 from tasks t
        join chain c on t.id = c.waits_for where c.n < 10000
    )
    select id, name, gone from chain order by n`);
  if (chain.length === 0 || chain[0]!.gone) return fail(400, "waits_gone", WORK_MESSAGES.waitsGone);
  const closes = row ? chain.findIndex((t) => t.id === row.id) : -1;
  if (closes < 0) return null;
  const names = [row!.name, ...chain.slice(0, closes + 1).map((t) => t.name)];
  return fail(409, "circle", WORK_MESSAGES.circle(names));
}

/** The columns for the fields. A new day also sets the day of the month a monthly task keeps. */
function columns(fields: Fields) {
  const { repeat, ...rest } = fields;
  return {
    ...rest,
    ...(repeat !== undefined && { repeatEvery: repeat?.every ?? null, repeatUnit: repeat?.unit ?? null }),
    ...(fields.dueOn !== undefined && { repeatDay: fields.dueOn ? dayOfMonth(fields.dueOn) : null }),
  };
}

const event = (session: GuardSession, taskId: string, now: Date) => ({
  taskId,
  memberId: session.member.id,
  via: currentVia()?.name ?? null,
  createdAt: now,
});

const log = (
  tx: Tx,
  session: GuardSession,
  action: string,
  task: TaskRow,
  project: ProjectRow,
  options: SaveOptions,
) =>
  record(tx, {
    action,
    memberId: session.member.id,
    actorEmail: session.member.email,
    actorName: session.member.name,
    ip: options.ip ?? null,
    targetType: "task",
    targetId: task.id,
    targetLabel: shortLabel(task.name),
    appSlug: project.appSlug,
  });

async function tellGiven(tx: Tx, session: GuardSession, task: TaskRow, project: ProjectRow): Promise<void> {
  if (!task.personId || task.personId === session.member.id || task.doneAt) return;
  await notifyLatest(tx, {
    memberId: task.personId,
    kind: "task.given",
    message: `${nameOf(session)} gave you "${shortLabel(task.name)}" in "${shortLabel(project.name)}".`,
    link: taskLink(project.id, task.id),
  });
}

export type NewTask = Fields & {
  projectId: string;
  name: string;
  /** The names of its parts. */
  parts?: readonly string[] | undefined;
};

export async function createTask(
  db: Db,
  session: GuardSession,
  input: NewTask,
  options: TaskOptions,
): Promise<{ ok: true; id: string } | WorkFailure> {
  const names = (input.parts ?? []).map(cleanName).filter(Boolean);
  if (names.some((n) => n.length > WORK_LIMITS.name)) return fail(400, "name_long", WORK_MESSAGES.nameLong);
  if (names.length > WORK_LIMITS.part) return fail(400, "parts_many", WORK_MESSAGES.partsMany);
  return db.transaction(async (tx) => {
    const project = await heldProject(tx, session, input.projectId, "share");
    if (!project) return projectNotFound();
    if (project.archivedAt) return fail(409, "archived", WORK_MESSAGES.archived);
    const read = await checked(tx, session, project, null, { ...input, name: input.name });
    if (!read.ok) return read;
    const states = await statesOf(tx, project.id);
    const state = read.fields.stateId ? states.find((s) => s.id === read.fields.stateId) : states[0];
    if (!state) return fail(400, "state_gone", WORK_MESSAGES.stateGone);
    const now = options.now ?? new Date();
    const [task] = await tx
      .insert(tasks)
      .values({
        ...columns(read.fields),
        name: read.fields.name!,
        projectId: project.id,
        stateId: state.id,
        createdBy: session.member.id,
        createdAt: now,
        updatedAt: now,
        ...(state.done && { doneAt: now, doneBy: session.member.id }),
      })
      .returning();
    if (names.length > 0)
      await tx
        .insert(taskParts)
        .values(names.map((name, position) => ({ taskId: task!.id, name, position })));
    await tx.insert(taskEvents).values({ ...event(session, task!.id, now), kind: "made" });
    await log(tx, session, "task.created", task!, project, options);
    await tellGiven(tx, session, task!, project);
    return { ok: true as const, id: task!.id };
  });
}

export type TaskChange = {
  fields: Fields & {
    /** true: to the last state; false: from there back to the first one. */
    done?: boolean | undefined;
  };
  /** What the member saw in the fields they change. When one is different by now, nothing is saved. */
  was?: Fields | undefined;
  /** For tools: the number from reading the task. When it is different by now, nothing is saved. */
  revision?: number | undefined;
};
export type TaskSaved = {
  ok: true;
  revision: number;
  /** The state it stands in now. */
  stateId: string;
  /** The next task of one that comes again. */
  next?: { id: string; dueOn: string };
  /** The name of the task it still waits for, although it is done. */
  waited?: string;
};

export async function updateTask(
  db: Db,
  session: GuardSession,
  id: string,
  { fields: sent, was = {}, revision }: TaskChange,
  options: TaskOptions,
): Promise<TaskSaved | WorkFailure> {
  return db.transaction(async (tx) => {
    const held = await heldTask(tx, session, id, sent.waitsFor ? "update" : "share");
    if (!held) return taskNotFound();
    const { task, project } = held;
    const before = fieldsOf(task);
    const differs = (Object.keys(was) as (keyof TaskFields)[]).some(
      (key) => key in KEYS && was[key] !== undefined && !same(was[key], before[key]),
    );
    if (differs || (revision !== undefined && revision !== task.revision))
      return fail(409, "changed", WORK_MESSAGES.taskChanged);
    const read = await checked(tx, session, project, task, sent);
    if (!read.ok) return read;
    const { fields } = read;
    const states = await statesOf(tx, project.id);
    if (sent.done !== undefined && sent.done !== (task.doneAt !== null) && fields.stateId === undefined)
      fields.stateId = sent.done ? states.at(-1)!.id : states[0]!.id;
    const to = states.find((s) => s.id === (fields.stateId ?? task.stateId));
    if (!to) return fail(400, "state_gone", WORK_MESSAGES.stateGone);

    const changed = (Object.keys(fields) as (keyof TaskFields)[]).filter(
      (key) => !same(fields[key], before[key]),
    );
    if (changed.length === 0) return { ok: true as const, revision: task.revision, stateId: to.id };
    const now = options.now ?? new Date();
    const finished = to.done && task.doneAt === null;
    const reopened = !to.done && task.doneAt !== null;
    const [after] = await tx
      .update(tasks)
      .set({
        ...columns(Object.fromEntries(changed.map((key) => [key, fields[key]]))),
        ...(finished && { doneAt: now, doneBy: session.member.id }),
        ...(reopened && { doneAt: null, doneBy: null }),
        revision: task.revision + 1,
        updatedAt: now,
      })
      .where(eq(tasks.id, id))
      .returning();

    const base = event(session, id, now);
    if (changed.includes("stateId"))
      await tx.insert(taskEvents).values({
        ...base,
        kind: "state",
        before: states.find((s) => s.id === task.stateId)?.name ?? null,
        after: to.name,
      });
    if (changed.includes("personId")) {
      await tx
        .insert(taskEvents)
        .values({ ...base, kind: "person", before: task.personId, after: after!.personId });
      await tellGiven(tx, session, after!, project);
    }
    if (changed.includes("dueOn"))
      await tx.insert(taskEvents).values({ ...base, kind: "due", before: task.dueOn, after: after!.dueOn });

    const saved: TaskSaved = { ok: true, revision: after!.revision, stateId: to.id };
    if (finished) {
      const next = await comesAgain(tx, session, after!, project, states[0]!.id, options.today, now);
      if (next) saved.next = next;
      const waited = await openName(tx, after!.waitsFor);
      if (waited) saved.waited = waited;
      await tellWaiting(tx, session, after!, project);
      await log(tx, session, "task.done", after!, project, options);
    }
    if (reopened) await takeBackNext(tx, id);
    return saved;
  });
}

async function openName(tx: Tx, id: string | null): Promise<string | null> {
  if (!id) return null;
  const [row] = await tx
    .select({ name: tasks.name })
    .from(tasks)
    .where(and(eq(tasks.id, id), isNull(tasks.doneAt), isNull(tasks.deletedAt)));
  return row?.name ?? null;
}

/** Makes the next one of a task that comes again, with the same person, parts, files and planned hours. */
async function comesAgain(
  tx: Tx,
  session: GuardSession,
  task: TaskRow,
  project: ProjectRow,
  stateId: string,
  today: string,
  now: Date,
): Promise<{ id: string; dueOn: string } | null> {
  if (!task.repeatEvery || !task.dueOn) return null;
  // Done, taken back and done again: the next one is there already, because somebody has worked on it.
  const [there] = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.madeFrom, task.id), isNull(tasks.deletedAt)));
  if (there) return null;
  const repeat = { every: task.repeatEvery, unit: task.repeatUnit! };
  const dueOn = nextDue(task.dueOn, repeat, today, task.repeatDay ?? undefined);
  // Whoever cannot open the project any more is not given another one.
  const people = task.personId ? await taskPeople(tx, project.appSlug) : [];
  const [next] = await tx
    .insert(tasks)
    .values({
      projectId: task.projectId,
      stateId,
      name: task.name,
      note: task.note,
      personId: people.some((p) => p.id === task.personId) ? task.personId : null,
      startsOn: task.startsOn && addDays(task.startsOn, daysBetween(task.dueOn, dueOn)),
      dueOn,
      priority: task.priority,
      plannedMinutes: task.plannedMinutes,
      repeatEvery: task.repeatEvery,
      repeatUnit: task.repeatUnit,
      repeatDay: task.repeatDay,
      madeFrom: task.id,
      mediaIds: task.mediaIds,
      createdBy: session.member.id,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: tasks.id });
  await tx.execute(sql`
    insert into task_parts (task_id, name, position)
    select ${next!.id}, name, position from task_parts where task_id = ${task.id}`);
  await tx.insert(taskEvents).values({ ...event(session, next!.id, now), kind: "made" });
  return { id: next!.id, dueOn };
}

/** Takes away the next one of a task that is open again, unless somebody has changed it or written about it. */
const takeBackNext = (tx: Tx, id: string) =>
  tx
    .delete(tasks)
    .where(
      and(
        eq(tasks.madeFrom, id),
        eq(tasks.revision, 1),
        isNull(tasks.doneAt),
        isNull(tasks.deletedAt),
        sql`not exists (select 1 from task_comments c where c.task_id = ${tasks}.id)`,
      ),
    );

/** Tells everybody whose task waited for this one that they can start, if they can still open it. */
async function tellWaiting(tx: Tx, session: GuardSession, done: TaskRow, project: ProjectRow): Promise<void> {
  const waiting = await tx
    .select({ id: tasks.id, name: tasks.name, personId: tasks.personId })
    .from(tasks)
    .where(and(eq(tasks.waitsFor, done.id), isNull(tasks.doneAt), isNull(tasks.deletedAt)));
  if (waiting.length === 0) return;
  const people = await taskPeople(tx, project.appSlug);
  for (const task of waiting)
    if (task.personId !== session.member.id && people.some((p) => p.id === task.personId))
      await notifyLatest(tx, {
        memberId: task.personId!,
        kind: "task.turn",
        message: `"${shortLabel(task.name)}" can start: "${shortLabel(done.name)}" is done.`,
        link: taskLink(project.id, task.id),
      });
}

export async function deleteTask(
  db: Db,
  session: GuardSession,
  id: string,
  options: SaveOptions = {},
): Promise<{ ok: true } | WorkFailure> {
  return db.transaction(async (tx) => {
    const held = await heldTask(tx, session, id);
    if (!held) return taskNotFound();
    await tx
      .update(tasks)
      .set({ deletedAt: options.now ?? new Date() })
      .where(eq(tasks.id, id));
    await log(tx, session, "task.deleted", held.task, held.project, options);
    return { ok: true as const };
  });
}

/** Brings back a task that was deleted in the last 30 days. */
export async function restoreTask(
  db: Db,
  session: GuardSession,
  id: string,
  options: SaveOptions = {},
): Promise<{ ok: true; projectId: string } | WorkFailure> {
  if (!mayWorkOnTasks(session) || !isUuid(id)) return taskNotFound();
  return db.transaction(async (tx) => {
    const [found] = await tx
      .select({ projectId: tasks.projectId })
      .from(tasks)
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .where(and(eq(tasks.id, id), myProjects(session)));
    // First the project, as in heldTask.
    const project = found && (await heldProject(tx, session, found.projectId!, "share"));
    const [task] = project
      ? await tx
          .select()
          .from(tasks)
          .where(and(eq(tasks.id, id), eq(tasks.projectId, project.id), isNotNull(tasks.deletedAt)))
          .for("update")
      : [];
    if (!project || !task) return fail(404, "not_deleted", WORK_MESSAGES.notDeleted);
    const now = options.now ?? new Date();
    // Another next one may have been made since. Then this one stands for itself.
    const twin = sql`exists (select 1 from tasks o where o.made_from = ${tasks}.made_from and o.deleted_at is null)`;
    await tx
      .update(tasks)
      .set({
        deletedAt: null,
        madeFrom: sql`case when ${twin} then null else ${tasks.madeFrom} end`,
        revision: task.revision + 1,
        updatedAt: now,
      })
      .where(eq(tasks.id, id));
    await tx.insert(taskEvents).values({ ...event(session, id, now), kind: "restored" });
    await log(tx, session, "task.restored", task, project, options);
    return { ok: true as const, projectId: project.id };
  });
}

/** Which project a state is in is checked by the caller; this only counts the tasks that stand in each. */
export const tasksInStates = (db: Pick<Db, "select">, projectId: string) =>
  db
    .select({ id: projectStates.id, tasks: sql<number>`count(${tasks.id})::int` })
    .from(projectStates)
    .leftJoin(tasks, and(eq(tasks.stateId, projectStates.id), isNull(tasks.deletedAt)))
    .where(eq(projectStates.projectId, projectId))
    .groupBy(projectStates.id);
