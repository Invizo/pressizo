import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { Db } from "../db/client";
import { media, members, projects, taskComments, taskEvents, taskParts, tasks } from "../db/schema";
import { isUuid } from "../docs/schema";
import { mediaInScope } from "../media/service";
import { effectivePermissions, type GuardSession } from "../rbac/authorize";
import { mayWorkOnTasks, myProjects } from "./access";
import { addDays, WAITING_SHOWS, type Priority, type Repeat } from "./days";
import { taskPeople, type TaskPerson } from "./people";
import { getProject, stillWaits, type Project } from "./projects";

export type TaskLine = {
  id: string;
  projectId: string;
  stateId: string;
  name: string;
  person: TaskPerson | null;
  startsOn: string | null;
  dueOn: string | null;
  priority: Priority | null;
  plannedMinutes: number | null;
  repeat: Repeat | null;
  /** The task it waits for, while that one is open. */
  waitsFor: { id: string; name: string } | null;
  parts: { done: number; all: number };
  comments: number;
  done: boolean;
  revision: number;
};
export type MyTask = TaskLine & { project: { id: string; name: string; app: string | null }; state: string };

const personName = (id: SQL) =>
  sql<string | null>`(select coalesce(nullif(m.name, ''), m.email) from members m where m.id = ${id})`;
const partsWhere = (more: SQL) =>
  sql<number>`(select count(*)::int from task_parts p where p.task_id = ${tasks}.id ${more})`;

const LINE = {
  id: tasks.id,
  projectId: tasks.projectId,
  stateId: tasks.stateId,
  name: tasks.name,
  personId: tasks.personId,
  personName: personName(sql`${tasks}.person_id`),
  startsOn: tasks.startsOn,
  dueOn: tasks.dueOn,
  priority: tasks.priority,
  plannedMinutes: tasks.plannedMinutes,
  repeatEvery: tasks.repeatEvery,
  repeatUnit: tasks.repeatUnit,
  waitsForId: tasks.waitsFor,
  waitsForName: sql<
    string | null
  >`(select w.name from tasks w where w.id = ${tasks}.waits_for and w.deleted_at is null and w.done_at is null)`,
  parts: partsWhere(sql``),
  partsDone: partsWhere(sql`and p.done`),
  comments: sql<number>`(select count(*)::int from task_comments c where c.task_id = ${tasks}.id)`,
  doneAt: tasks.doneAt,
  revision: tasks.revision,
};
type Row = {
  id: string;
  projectId: string | null;
  stateId: string | null;
  name: string;
  personId: string | null;
  personName: string | null;
  startsOn: string | null;
  dueOn: string | null;
  priority: Priority | null;
  plannedMinutes: number | null;
  repeatEvery: number | null;
  repeatUnit: Repeat["unit"] | null;
  waitsForId: string | null;
  waitsForName: string | null;
  parts: number;
  partsDone: number;
  comments: number;
  doneAt: Date | null;
  revision: number;
};

const line = (r: Row): TaskLine => ({
  id: r.id,
  projectId: r.projectId!,
  stateId: r.stateId!,
  name: r.name,
  person: r.personId === null ? null : { id: r.personId, name: r.personName ?? "" },
  startsOn: r.startsOn,
  dueOn: r.dueOn,
  priority: r.priority,
  plannedMinutes: r.plannedMinutes,
  repeat: r.repeatEvery === null ? null : { every: r.repeatEvery, unit: r.repeatUnit! },
  waitsFor: r.waitsForId && r.waitsForName !== null ? { id: r.waitsForId, name: r.waitsForName } : null,
  parts: { done: r.partsDone, all: r.parts },
  comments: r.comments,
  done: r.doneAt !== null,
  revision: r.revision,
});

/** First what is due first, then what is more urgent, then what was written down first. */
const ORDER = [
  sql`${tasks.dueOn} asc nulls last`,
  sql`case ${tasks.priority} when 'urgent' then 0 when 'high' then 1 when 'low' then 3 else 2 end`,
  asc(tasks.createdAt),
  asc(tasks.id),
];

const read = (db: Db, session: GuardSession, ...more: (SQL | undefined)[]) =>
  db
    .select(LINE)
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(isNull(tasks.deletedAt), myProjects(session), ...more));

/** Tasks that are done are sent this many at a time, the newest first. */
export const DONE_SHOWN = 50;

export type ProjectTasks = {
  tasks: TaskLine[];
  /** Done tasks that are not in the answer. */ moreDone: number;
};

/** The tasks of one project: every open one, and the ones done last or all of them. */
export async function projectTasks(
  db: Db,
  session: GuardSession,
  projectId: string,
  { allDone = false }: { allDone?: boolean } = {},
): Promise<ProjectTasks> {
  if (!mayWorkOnTasks(session) || !isUuid(projectId)) return { tasks: [], moreDone: 0 };
  const here = eq(tasks.projectId, projectId);
  const [open, done, [count]] = await Promise.all([
    read(db, session, here, isNull(tasks.doneAt)).orderBy(...ORDER),
    read(db, session, here, isNotNull(tasks.doneAt))
      .orderBy(desc(tasks.doneAt), asc(tasks.id))
      .limit(allDone ? 10_000 : DONE_SHOWN),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(tasks)
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .where(and(here, isNull(tasks.deletedAt), isNotNull(tasks.doneAt), myProjects(session))),
  ]);
  return { tasks: [...open, ...done].map(line), moreDone: count!.n - done.length };
}

export type MyTasks = {
  tasks: MyTask[];
  /** Tasks of this member that wait for another one and are not in the answer. */
  waiting: number;
};

/**
 * The open tasks of the member who asks, from every project that is not archived. One that waits for another comes up two
 * days before its own day.
 */
export async function myTasks(
  db: Db,
  session: GuardSession,
  today: string,
  { waiting = false }: { waiting?: boolean } = {},
): Promise<MyTasks> {
  if (!mayWorkOnTasks(session)) return { tasks: [], waiting: 0 };
  const soon = addDays(today, WAITING_SHOWS);
  const rows = await db
    .select({
      ...LINE,
      held: sql<boolean>`(${stillWaits} and coalesce(${tasks.dueOn} > ${soon}, true))`,
      projectName: projects.name,
      app: projects.appSlug,
      state: sql<string>`(select s.name from project_states s where s.id = ${tasks}.state_id)`,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(
      and(
        eq(tasks.personId, session.member.id),
        isNull(tasks.doneAt),
        isNull(tasks.deletedAt),
        isNull(projects.archivedAt),
        myProjects(session),
      ),
    )
    .orderBy(...ORDER);
  const now = waiting ? rows : rows.filter((r) => !r.held);
  return {
    tasks: now.map((r) => ({
      ...line(r),
      project: { id: r.projectId!, name: r.projectName, app: r.app },
      state: r.state,
    })),
    waiting: rows.length - now.length,
  };
}

export type DeletedTask = { id: string; name: string; deletedAt: Date };

/** What was deleted from a project in the last 30 days (work/cleanup.ts), the newest first. */
export async function deletedTasks(db: Db, session: GuardSession, projectId: string): Promise<DeletedTask[]> {
  if (!mayWorkOnTasks(session) || !isUuid(projectId)) return [];
  const rows = await db
    .select({ id: tasks.id, name: tasks.name, deletedAt: tasks.deletedAt })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(eq(tasks.projectId, projectId), isNotNull(tasks.deletedAt), myProjects(session)))
    .orderBy(desc(tasks.deletedAt));
  return rows.map((r) => ({ ...r, deletedAt: r.deletedAt! }));
}

/** Tasks and projects by name for the search, the ones changed last first. */
export async function searchWork(
  db: Db,
  session: GuardSession,
  words: string,
  limit: number,
): Promise<{
  projects: { id: string; name: string }[];
  tasks: { id: string; name: string; project: string; projectId: string }[];
}> {
  if (!mayWorkOnTasks(session)) return { projects: [], tasks: [] };
  const like = `%${words.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const [foundProjects, foundTasks] = await Promise.all([
    db
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(
        and(myProjects(session), words ? sql`${projects.name} ilike ${like}` : isNull(projects.archivedAt)),
      )
      .orderBy(sql`${projects.archivedAt} is not null`, desc(projects.updatedAt))
      .limit(limit),
    db
      .select({
        id: tasks.id,
        name: tasks.name,
        project: projects.name,
        projectId: projects.id,
      })
      .from(tasks)
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .where(
        and(
          isNull(tasks.deletedAt),
          myProjects(session),
          words
            ? or(sql`${tasks.name} ilike ${like}`, sql`${tasks.note} ilike ${like}`)
            : and(isNull(tasks.doneAt), isNull(projects.archivedAt)),
        ),
      )
      .orderBy(sql`${tasks.doneAt} is not null`, desc(tasks.updatedAt))
      .limit(limit),
  ]);
  return { projects: foundProjects, tasks: foundTasks };
}

/** A task in the Calendar. */
export type TaskDay = {
  id: string;
  name: string;
  day: string;
  done: boolean;
  project: { id: string; name: string };
  person: string | null;
};
export type TaskDays = {
  tasks: TaskDay[];
  /** Tasks of these days that are not in the answer, because there are too many. */
  more: number;
  /** Projects this member works in, with tasks on these days or without. */
  projects: number;
};
const DAYS_MOST = 1_000;

/**
 * Tasks due from one day to another, both included, of projects that are not archived. With an app, those of its
 * projects and of the ones for the whole team.
 */
export async function taskDays(
  db: Db,
  session: GuardSession,
  { from, to, app }: { from: string; to: string; app?: string | null },
): Promise<TaskDays> {
  if (!mayWorkOnTasks(session)) return { tasks: [], more: 0, projects: 0 };
  const active = and(
    isNull(projects.archivedAt),
    myProjects(session),
    app ? or(isNull(projects.appSlug), eq(projects.appSlug, app)) : undefined,
  );
  const [counted] = await db.select({ n: count() }).from(projects).where(active);
  if (counted!.n === 0) return { tasks: [], more: 0, projects: 0 };
  const rows = await db
    .select({
      id: tasks.id,
      name: tasks.name,
      day: sql<string>`${tasks.dueOn}`,
      doneAt: tasks.doneAt,
      project: { id: projects.id, name: projects.name },
      person: personName(sql`${tasks}.person_id`),
      all: sql<number>`count(*) over ()::int`,
    })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(isNull(tasks.deletedAt), active, gte(tasks.dueOn, from), lte(tasks.dueOn, to)))
    .orderBy(...ORDER)
    .limit(DAYS_MOST);
  return {
    tasks: rows.map(({ all: _, doneAt, ...r }) => ({ ...r, done: doneAt !== null })),
    more: (rows[0]?.all ?? 0) - rows.length,
    projects: counted!.n,
  };
}

export type TaskFile = {
  id: string;
  /** null: deleted, or not for this member to see. */
  file: { name: string; mimeType: string; description: string } | null;
};
export type TaskEntry =
  | { id: string; kind: "comment"; by: string | null; mine: boolean; text: string; at: Date }
  | {
      id: string;
      kind: "made" | "state" | "person" | "due" | "restored";
      by: string | null;
      via: string | null;
      before: string | null;
      after: string | null;
      at: Date;
    };
export type TaskDetail = TaskLine & {
  note: string;
  project: Project;
  parts: { done: number; all: number };
  steps: { id: string; name: string; done: boolean }[];
  files: TaskFile[];
  /** Comments and what was changed, the newest first. */
  history: TaskEntry[];
  /** Who can be given it. */
  people: TaskPerson[];
  /** Other open tasks of the project, which it could wait for. */
  others: { id: string; name: string }[];
};

const HISTORY = 200;

export async function getTask(db: Db, session: GuardSession, id: string): Promise<TaskDetail | null> {
  if (!mayWorkOnTasks(session) || !isUuid(id)) return null;
  const [row] = await db
    .select({ ...LINE, note: tasks.note, mediaIds: tasks.mediaIds })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(eq(tasks.id, id), isNull(tasks.deletedAt), myProjects(session)));
  if (!row) return null;
  const project = (await getProject(db, session, row.projectId!))!;
  const [steps, files, history, people, others] = await Promise.all([
    db
      .select({ id: taskParts.id, name: taskParts.name, done: taskParts.done })
      .from(taskParts)
      .where(eq(taskParts.taskId, id))
      .orderBy(asc(taskParts.position), asc(taskParts.id)),
    filesOf(db, session, row.mediaIds),
    historyOf(db, session, id),
    taskPeople(db, project.app?.slug ?? null),
    db
      .select({ id: tasks.id, name: tasks.name })
      .from(tasks)
      .where(
        and(
          eq(tasks.projectId, row.projectId!),
          ne(tasks.id, id),
          isNull(tasks.doneAt),
          isNull(tasks.deletedAt),
        ),
      )
      .orderBy(...ORDER),
  ]);
  return {
    ...line(row),
    note: row.note,
    project,
    steps,
    files,
    history,
    people,
    others,
  };
}

async function filesOf(db: Db, session: GuardSession, ids: readonly string[]): Promise<TaskFile[]> {
  if (ids.length === 0) return [];
  const rows = effectivePermissions(session).includes("blog.view")
    ? await db
        .select()
        .from(media)
        .where(and(inArray(media.id, [...ids]), isNull(media.deletedAt)))
    : [];
  const open = new Map(rows.filter((r) => mediaInScope(session, r)).map((r) => [r.id, r]));
  return ids.map((id) => {
    const row = open.get(id);
    return {
      id,
      file: row ? { name: row.fileName, mimeType: row.mimeType, description: row.description } : null,
    };
  });
}

/** Only for a task that was read with the condition before. */
async function historyOf(db: Db, session: GuardSession, taskId: string): Promise<TaskEntry[]> {
  const by = sql<string | null>`coalesce(nullif(${members.name}, ''), ${members.email})`;
  const [comments, events] = await Promise.all([
    db
      .select({
        id: taskComments.id,
        memberId: taskComments.memberId,
        by,
        text: taskComments.text,
        at: taskComments.createdAt,
      })
      .from(taskComments)
      .leftJoin(members, eq(members.id, taskComments.memberId))
      .where(eq(taskComments.taskId, taskId))
      .orderBy(desc(taskComments.createdAt))
      .limit(HISTORY),
    db
      .select({
        id: taskEvents.id,
        kind: taskEvents.kind,
        by,
        via: taskEvents.via,
        // Members are kept by number, so a name that was changed is right in old lines too.
        before: named(taskEvents.before),
        after: named(taskEvents.after),
        at: taskEvents.createdAt,
      })
      .from(taskEvents)
      .leftJoin(members, eq(members.id, taskEvents.memberId))
      .where(eq(taskEvents.taskId, taskId))
      .orderBy(desc(taskEvents.createdAt))
      .limit(HISTORY),
  ]);
  return [
    ...comments.map(({ memberId, ...c }) => ({
      ...c,
      kind: "comment" as const,
      mine: memberId === session.member.id,
    })),
    ...events,
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, HISTORY);
}

const named = (value: typeof taskEvents.before | typeof taskEvents.after) =>
  sql<
    string | null
  >`case when ${taskEvents.kind} = 'person' then ${personName(sql`${value}::uuid`)} else ${value} end`;
