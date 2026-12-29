import { todayIn } from "@studio/core/blog/time";
import { PROJECT_PERMISSION, TASK_PERMISSION } from "@studio/core/work/access";
import { PRIORITIES, REPEAT_MOST, REPEAT_UNITS } from "@studio/core/work/days";
import { taskLink } from "@studio/core/work/link";
import {
  deletedTasks,
  getTask,
  myTasks,
  projectTasks,
  searchWork,
  type TaskDetail,
  type TaskLine,
} from "@studio/core/work/list";
import { WORK_LIMITS, WORK_MESSAGES } from "@studio/core/work/messages";
import { addComment, addParts, changePart, deleteComment, deletePart } from "@studio/core/work/parts";
import { taskPeople } from "@studio/core/work/people";
import {
  archiveProject,
  createProject,
  getProject,
  listProjects,
  updateProject,
  type Project,
} from "@studio/core/work/projects";
import { STATE_LIMITS, STATE_SETS } from "@studio/core/work/states";
import {
  createTask,
  deleteTask,
  restoreTask,
  tasksInStates,
  updateTask,
  type TaskFields,
  type TaskSaved,
} from "@studio/core/work/tasks";
import { z } from "zod";
import {
  CONFLICT_MESSAGE,
  idField,
  iso,
  operation,
  OperationError,
  pageInput,
  pageOf,
  pageOutput,
  revisionField,
  time,
  unwrap,
  type Operation,
  type OperationContext,
} from "../operation";
import { message, opensAt } from "./docs-shared";
import { studioUrl } from "./social";
import { appField } from "./studio";

const WORK = { area: "tasks", permissions: [TASK_PERMISSION] } as const satisfies Partial<Operation>;
const MANAGE = { area: "tasks", permissions: [PROJECT_PERMISSION] } as const satisfies Partial<Operation>;
const HARMLESS = { destructive: false, public: false };

const optionsOf = (ctx: OperationContext) => ({ ip: ctx.actor.ip, now: ctx.studio.now() });
const todayOf = (ctx: OperationContext) => todayIn(ctx.studio.timeZone, ctx.studio.now());
const dayOptionsOf = (ctx: OperationContext) => ({ ...optionsOf(ctx), today: todayOf(ctx) });

const projectUrl = (ctx: OperationContext, id: string) => studioUrl(ctx, `/tasks/projects/${id}`);
const taskUrl = (ctx: OperationContext, projectId: string, id: string) =>
  studioUrl(ctx, taskLink(projectId, id));

async function projectOf(ctx: OperationContext, id: string): Promise<Project> {
  const project = await getProject(ctx.studio.db, ctx.session, id);
  if (!project) throw new OperationError(404, "not_found", WORK_MESSAGES.projectNotFound);
  return project;
}
async function taskOf(ctx: OperationContext, id: string): Promise<TaskDetail> {
  const task = await getTask(ctx.studio.db, ctx.session, id);
  if (!task) throw new OperationError(404, "not_found", WORK_MESSAGES.taskNotFound);
  return task;
}

/** The number a service counts with. What was never one of ours is older than everything. */
const numberOf = (revision: string) => (/^\d{1,9}$/.test(revision) ? Number(revision) : 0);
/** `unwrap`, with a change made meanwhile called like everywhere for tools. */
function saved<R extends Parameters<typeof unwrap>[0]>(result: R) {
  if (!result.ok && (result as { code: string }).code === "changed")
    throw new OperationError(409, "conflict", CONFLICT_MESSAGE);
  return unwrap(result);
}

const revision = z.string().describe("Send this with the next change.");
const name = z.string().max(WORK_LIMITS.name);
const projectName = name.describe("The project's name: the client, or what it is for.");
const taskName = name.describe("What has to be done, in a few words.");
const person = z
  .object({ id: z.uuid().describe("Their ID."), name: z.string().describe("Their name.") })
  .nullable();
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Write the day as 2027-01-31.")
  .nullable();
const repeat = z
  .strictObject({
    every: z.number().int().min(1).max(REPEAT_MOST).describe("1 for every one, 2 for every second one."),
    unit: z.enum(REPEAT_UNITS).describe("What is counted."),
  })
  .nullable();

const taskFields = {
  note: z
    .string()
    .max(WORK_LIMITS.note)
    .describe("What is to do, as plain text. Addresses in it become links."),
  personId: z
    .uuid()
    .nullable()
    .describe("The ID of who does it, from the people in get_project, or null for nobody. They are told."),
  startsOn: day.describe("The day it starts, for example 2027-01-31, or null."),
  dueOn: day.describe("The day it is due, for example 2027-01-31, or null."),
  priority: z.enum(PRIORITIES).nullable().describe("null: normal."),
  plannedHours: z
    .number()
    .min(0)
    .max(WORK_LIMITS.hours)
    .nullable()
    .describe("How many hours it should take, for example 1.5, or null."),
  waitsFor: z
    .uuid()
    .nullable()
    .describe("The ID of another task of the same project that has to be done first, or null."),
  repeat: repeat.describe(
    "Makes the next one when it is done, due one interval after this one. It needs a day. null: once.",
  ),
  fileIds: z.array(z.uuid()).max(WORK_LIMITS.files).describe("IDs of files from Files that belong to it."),
};
type TaskInput = {
  [K in keyof typeof taskFields]?: z.output<(typeof taskFields)[K]> | undefined;
};
const given = <T extends object>(fields: T) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;
const fieldsOf = ({ plannedHours, fileIds, ...rest }: TaskInput): Partial<TaskFields> =>
  given({
    ...rest,
    plannedMinutes:
      plannedHours === undefined ? undefined : plannedHours ? Math.round(plannedHours * 60) : null,
    mediaIds: fileIds,
  });
const hours = (minutes: number | null) => (minutes === null ? null : Math.round(minutes / 0.6) / 100);

const lineOutput = {
  id: z.uuid().describe("The task's ID."),
  name: z.string().describe("What has to be done."),
  state: z.string().describe("The state it stands in."),
  done: z.boolean().describe("true: it is done."),
  person: person.describe("Who does it. null: nobody yet."),
  startsOn: z.string().nullable().describe("The day it starts."),
  dueOn: z.string().nullable().describe("The day it is due."),
  daysLate: z.number().describe("How many days its day has passed while it is open. 0: it is not late."),
  priority: z.enum(PRIORITIES).nullable().describe("null: normal."),
  plannedHours: z.number().nullable().describe("How many hours it should take."),
  repeat: repeat.describe("How it comes again. null: once."),
  waitsFor: z
    .object({ id: z.uuid().describe("Its ID."), name: z.string().describe("Its name.") })
    .nullable()
    .describe("The open task that has to be done first."),
  revision,
};
const lineOf = (task: TaskLine, state: string, today: string) => ({
  id: task.id,
  name: task.name,
  state,
  done: task.done,
  person: task.person,
  startsOn: task.startsOn,
  dueOn: task.dueOn,
  daysLate:
    task.done || !task.dueOn || task.dueOn >= today
      ? 0
      : Math.round((Date.parse(today) - Date.parse(task.dueOn)) / 86_400_000),
  priority: task.priority,
  plannedHours: hours(task.plannedMinutes),
  repeat: task.repeat,
  waitsFor: task.waitsFor,
  revision: String(task.revision),
});
const countsOutput = {
  parts: z.number().describe("How many parts it has."),
  partsDone: z.number().describe("How many of them are done."),
  comments: z.number().describe("How many comments it has."),
};
const countsOf = (task: TaskLine) => ({
  parts: task.parts.all,
  partsDone: task.parts.done,
  comments: task.comments,
});
/** Open ones first, by their day. */
const orderKey = (task: Pick<TaskLine, "id" | "done" | "dueOn">) =>
  `${task.done ? 1 : 0}|${task.dueOn ?? "9999"}|${task.id}`;

const app = z
  .string()
  .nullable()
  .describe("The slug of the app it belongs to. null: it is for the whole team.");
const changedProject = z.object({
  id: z.uuid().describe("The project's ID."),
  revision,
  studioUrl: opensAt,
  message,
});
const changedTask = z.object({
  id: z.uuid().describe("The task's ID."),
  revision,
  studioUrl: opensAt,
  message,
});
async function afterProject(ctx: OperationContext, id: string, said: string) {
  const { revision: now } = await projectOf(ctx, id);
  return { id, revision: String(now), studioUrl: projectUrl(ctx, id), message: said };
}
async function afterTask(ctx: OperationContext, id: string, said: string) {
  const task = await taskOf(ctx, id);
  return {
    id,
    revision: String(task.revision),
    studioUrl: taskUrl(ctx, task.projectId, id),
    message: said,
  };
}
/** What came of a change beside the change itself. */
const alsoSaid = ({ next, waited }: TaskSaved): string =>
  [
    "Task changed.",
    ...(next ? [`The next one is due on ${next.dueOn}.`] : []),
    ...(waited ? ["It waited for another task that is still open."] : []),
  ].join(" ");

export const tasksOperations: readonly Operation[] = [
  operation({
    ...WORK,
    name: "list_projects",
    title: "List the projects",
    description:
      "The projects of the team with how many of their tasks are done and late, by name. Without archived, only the active ones.",
    scope: "read",
    http: { method: "GET", path: "/projects" },
    marks: HARMLESS,
    input: z.strictObject({
      archived: z.boolean().optional().describe("true: the archived ones instead."),
      ...pageInput,
    }),
    output: z.object({
      items: z
        .array(
          z.object({
            id: z.uuid().describe("The project's ID."),
            name: z.string().describe("Its name."),
            app,
            tasks: z.number().describe("How many tasks it has."),
            done: z.number().describe("How many of them are done."),
            late: z.number().describe("How many open ones are late."),
            next: z
              .object({
                id: z.uuid().describe("The task's ID."),
                name: z.string().describe("Its name."),
                dueOn: z.string().describe("The day it is due."),
              })
              .nullable()
              .describe("The open task that is due first and waits for no other."),
            studioUrl: opensAt,
          }),
        )
        .describe("The projects of this page."),
      ...pageOutput,
    }),
    async run(ctx, { archived = false, ...page }) {
      const rows = await listProjects(ctx.studio.db, ctx.session, todayOf(ctx), { archived });
      const { items, nextCursor } = pageOf(rows, (p) => `${p.name.toLowerCase()}|${p.id}`, page, "oldest");
      return {
        items: items.map((p) => ({
          id: p.id,
          name: p.name,
          app: p.app?.slug ?? null,
          tasks: p.tasks,
          done: p.done,
          late: p.late,
          next: p.next,
          studioUrl: projectUrl(ctx, p.id),
        })),
        nextCursor,
      };
    },
  }),

  operation({
    ...WORK,
    name: "find_tasks",
    title: "Find projects and tasks",
    description:
      "Projects with these words in their name, and tasks with them in their name or text, the open ones first and what was changed last first. Without words: what was changed last.",
    scope: "read",
    http: { method: "GET", path: "/task-search" },
    marks: HARMLESS,
    input: z.strictObject({
      words: z.string().max(200).optional().describe("The words to look for."),
      limit: z.number().int().min(1).max(50).optional().describe("How many of each at most. 20 without it."),
    }),
    output: z.object({
      projects: z
        .array(
          z.object({
            id: z.uuid().describe("The project's ID."),
            name: z.string().describe("Its name."),
            studioUrl: opensAt,
          }),
        )
        .describe("The projects."),
      tasks: z
        .array(
          z.object({
            id: z.uuid().describe("The task's ID."),
            name: z.string().describe("Its name."),
            project: z
              .object({ id: z.uuid().describe("Its ID."), name: z.string().describe("Its name.") })
              .describe("The project it belongs to."),
            studioUrl: opensAt,
          }),
        )
        .describe("The tasks. get_task has the rest of one."),
    }),
    async run(ctx, { words = "", limit = 20 }) {
      const found = await searchWork(ctx.studio.db, ctx.session, words.trim(), limit);
      return {
        projects: found.projects.map((p) => ({ ...p, studioUrl: projectUrl(ctx, p.id) })),
        tasks: found.tasks.map(({ id, name, project, projectId }) => ({
          id,
          name,
          project: { id: projectId, name: project },
          studioUrl: taskUrl(ctx, projectId, id),
        })),
      };
    },
  }),

  operation({
    ...WORK,
    name: "get_project",
    title: "Read a project",
    description:
      "One project with its states in their order and the people who can be given its tasks. list_project_tasks has the tasks.",
    scope: "read",
    http: { method: "GET", path: "/projects/{id}" },
    marks: HARMLESS,
    input: z.strictObject({ id: idField("the project") }),
    output: z.object({
      id: z.uuid().describe("The project's ID."),
      name: z.string().describe("Its name."),
      app,
      archived: z.boolean().describe("true: its open tasks are in nobody's list."),
      states: z
        .array(
          z.object({
            id: z.uuid().describe("The state's ID."),
            name: z.string().describe("Its name."),
            done: z.boolean().describe("true: what stands here is done. It is always the last one."),
            tasks: z.number().describe("How many tasks stand in it."),
          }),
        )
        .describe("The states, in their order."),
      people: z.array(person.unwrap()).describe("Who can be given a task here."),
      revision,
      studioUrl: opensAt,
    }),
    async run(ctx, { id }) {
      const project = await projectOf(ctx, id);
      const [counts, people] = await Promise.all([
        tasksInStates(ctx.studio.db, id),
        taskPeople(ctx.studio.db, project.app?.slug ?? null),
      ]);
      return {
        id,
        name: project.name,
        app: project.app?.slug ?? null,
        archived: project.archived,
        states: project.states.map((s) => ({ ...s, tasks: counts.find((c) => c.id === s.id)?.tasks ?? 0 })),
        people,
        revision: String(project.revision),
        studioUrl: projectUrl(ctx, id),
      };
    },
  }),

  operation({
    ...MANAGE,
    name: "create_project",
    title: "Create a project",
    description:
      "Creates a project for a client or a goal. It begins with a set of states, or with names of your own.",
    scope: "write",
    http: { method: "POST", path: "/projects" },
    marks: HARMLESS,
    input: z.strictObject({
      name: projectName,
      app: appField
        .nullable()
        .optional()
        .describe(
          "The app it belongs to, or null for the whole team. Members limited to other apps do not see it.",
        ),
      states: z
        .union([
          z.enum(Object.keys(STATE_SETS) as [keyof typeof STATE_SETS]),
          z.array(z.string().max(STATE_LIMITS.name)).min(STATE_LIMITS.least).max(STATE_LIMITS.most),
        ])
        .optional()
        .describe(
          `${Object.entries(STATE_SETS)
            .map(([key, names]) => `${key}: ${names.join(", ")}`)
            .join(". ")}. Or a list of names, the last one for what is done. Without it: simple.`,
        ),
    }),
    output: changedProject,
    async run(ctx, { name, app: appSlug, states }) {
      const made = unwrap(
        await createProject(ctx.studio.db, ctx.session, { name, appSlug, states }, optionsOf(ctx)),
      );
      return afterProject(ctx, made.id, "Project created.");
    },
  }),

  operation({
    ...MANAGE,
    name: "update_project",
    title: "Change a project",
    description:
      "Changes a project's name, app or states, and leaves what is not sent. States are sent as a whole, in their new order. Tasks of a state that is left out move to the one before it.",
    scope: "write",
    http: { method: "PATCH", path: "/projects/{id}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({
      id: idField("the project"),
      revision: revisionField,
      name: projectName.optional(),
      app: appField
        .nullable()
        .optional()
        .describe("The app it belongs to, or null for the whole team. It decides who sees the project."),
      states: z
        .array(
          z.strictObject({
            id: z
              .uuid()
              .nullable()
              .optional()
              .describe("The state's ID from get_project. New ones have none."),
            name: z.string().max(STATE_LIMITS.name).describe("Its name."),
          }),
        )
        .min(STATE_LIMITS.least)
        .max(STATE_LIMITS.most)
        .optional()
        .describe("All states in their new order. The last one stays the one for what is done."),
    }),
    output: changedProject,
    async run(ctx, { id, revision: read, name, app: appSlug, states }) {
      saved(
        await updateProject(
          ctx.studio.db,
          ctx.session,
          id,
          { revision: numberOf(read), name, appSlug, states },
          optionsOf(ctx),
        ),
      );
      return afterProject(ctx, id, "Project changed.");
    },
  }),

  operation({
    ...MANAGE,
    name: "archive_project",
    title: "Archive a project or bring it back",
    description:
      "Puts a finished project away. Its open tasks leave the lists of everybody and come back with it. Nothing is deleted.",
    scope: "write",
    http: { method: "PUT", path: "/projects/{id}/archived" },
    marks: HARMLESS,
    input: z.strictObject({
      id: idField("the project"),
      archived: z.boolean().describe("false: brings it back."),
    }),
    output: changedProject,
    async run(ctx, { id, archived }) {
      unwrap(await archiveProject(ctx.studio.db, ctx.session, id, archived, optionsOf(ctx)));
      return afterProject(ctx, id, archived ? "Project archived." : "The project is back.");
    },
  }),

  operation({
    ...WORK,
    name: "list_my_tasks",
    title: "List my tasks",
    description:
      "The open tasks of this member from every active project, by their day. A task that waits for another one is left out until two days before its own day.",
    scope: "read",
    http: { method: "GET", path: "/my-tasks" },
    marks: HARMLESS,
    input: z.strictObject({
      waiting: z.boolean().optional().describe("true: also those that wait for another task."),
      ...pageInput,
    }),
    output: z.object({
      items: z
        .array(
          z.object({
            ...lineOutput,
            ...countsOutput,
            project: z
              .object({ id: z.uuid().describe("Its ID."), name: z.string().describe("Its name.") })
              .describe("The project it belongs to."),
            studioUrl: opensAt,
          }),
        )
        .describe("The tasks of this page."),
      waiting: z.number().describe("How many tasks wait for another one and are not in the answer."),
      ...pageOutput,
    }),
    async run(ctx, { waiting = false, ...page }) {
      const today = todayOf(ctx);
      const mine = await myTasks(ctx.studio.db, ctx.session, today, { waiting });
      const { items, nextCursor } = pageOf(mine.tasks, orderKey, page, "oldest");
      return {
        items: items.map((task) => ({
          ...lineOf(task, task.state, today),
          ...countsOf(task),
          project: { id: task.project.id, name: task.project.name },
          studioUrl: taskUrl(ctx, task.projectId, task.id),
        })),
        waiting: mine.waiting,
        nextCursor,
      };
    },
  }),

  operation({
    ...WORK,
    name: "list_project_tasks",
    title: "List the tasks of a project",
    description: "The tasks of a project, the open ones first and by their day.",
    scope: "read",
    http: { method: "GET", path: "/projects/{projectId}/tasks" },
    marks: HARMLESS,
    input: z.strictObject({
      projectId: idField("the project"),
      done: z.boolean().optional().describe("true: only what is done. false: only what is open."),
      person: z
        .union([z.uuid(), z.literal("nobody")])
        .optional()
        .describe("Only the tasks of the member with this ID, or nobody for those without a person."),
      ...pageInput,
    }),
    output: z.object({
      items: z
        .array(z.object({ ...lineOutput, ...countsOutput, studioUrl: opensAt }))
        .describe("The tasks of this page."),
      ...pageOutput,
    }),
    async run(ctx, { projectId, done, person: who, ...page }) {
      const project = await projectOf(ctx, projectId);
      const { tasks } = await projectTasks(ctx.studio.db, ctx.session, projectId, {
        allDone: done !== false,
      });
      const wanted = tasks.filter(
        (task) =>
          (done === undefined || task.done === done) &&
          (who === undefined || (who === "nobody" ? !task.person : task.person?.id === who)),
      );
      const { items, nextCursor } = pageOf(wanted, orderKey, page, "oldest");
      const today = todayOf(ctx);
      const stateOf = new Map(project.states.map((s) => [s.id, s.name]));
      return {
        items: items.map((task) => ({
          ...lineOf(task, stateOf.get(task.stateId) ?? "", today),
          ...countsOf(task),
          studioUrl: taskUrl(ctx, projectId, task.id),
        })),
        nextCursor,
      };
    },
  }),

  operation({
    ...WORK,
    name: "get_task",
    title: "Read a task",
    description:
      "One task with its text, parts, files and comments, and who changed its state, person or day.",
    scope: "read",
    http: { method: "GET", path: "/tasks/{id}" },
    marks: HARMLESS,
    input: z.strictObject({ id: idField("the task") }),
    output: z.object({
      ...lineOutput,
      stateId: z.uuid().describe("The ID of its state."),
      project: z
        .object({
          id: z.uuid().describe("Its ID."),
          name: z.string().describe("Its name."),
          app,
          states: z
            .array(z.object({ id: z.uuid().describe("Its ID."), name: z.string().describe("Its name.") }))
            .describe("The states a task can stand in, the last one for what is done."),
        })
        .describe("The project it belongs to."),
      note: z.string().describe("What is to do."),
      parts: z
        .array(
          z.object({
            id: z.uuid().describe("The part's ID."),
            name: z.string().describe("What it is."),
            done: z.boolean().describe("true: it is ticked."),
          }),
        )
        .describe("Its parts, in their order."),
      files: z
        .array(
          z.object({
            id: z.uuid().describe("The file's ID, for get_file."),
            name: z.string().nullable().describe("Its name. null: deleted, or not for this member."),
          }),
        )
        .describe("Files that belong to it."),
      comments: z
        .array(
          z.object({
            id: z.uuid().describe("The comment's ID."),
            text: z.string().describe("What it says."),
            by: z.string().nullable().describe("Who wrote it. null: somebody who left."),
            mine: z.boolean().describe("true: this member wrote it."),
            createdAt: time,
          }),
        )
        .describe("The comments, newest first."),
      history: z
        .array(
          z.object({
            what: z.enum(["made", "state", "person", "due", "restored"]).describe("What was changed."),
            before: z.string().nullable().describe("The value before."),
            after: z.string().nullable().describe("The value after."),
            by: z.string().nullable().describe("Who did it. null: somebody who left."),
            at: time,
          }),
        )
        .describe("What was done to it, newest first."),
      studioUrl: opensAt,
    }),
    async run(ctx, { id }) {
      const task = await taskOf(ctx, id);
      const { project } = task;
      return {
        ...lineOf(task, project.states.find((s) => s.id === task.stateId)?.name ?? "", todayOf(ctx)),
        stateId: task.stateId,
        project: {
          id: project.id,
          name: project.name,
          app: project.app?.slug ?? null,
          states: project.states.map((s) => ({ id: s.id, name: s.name })),
        },
        note: task.note,
        parts: task.steps,
        files: task.files.map((f) => ({ id: f.id, name: f.file?.name ?? null })),
        comments: task.history.flatMap((e) =>
          e.kind === "comment"
            ? [{ id: e.id, text: e.text, by: e.by, mine: e.mine, createdAt: iso(e.at) }]
            : [],
        ),
        history: task.history.flatMap((e) =>
          e.kind === "comment"
            ? []
            : [{ what: e.kind, before: e.before, after: e.after, by: e.by, at: iso(e.at) }],
        ),
        studioUrl: taskUrl(ctx, project.id, id),
      };
    },
  }),

  operation({
    ...WORK,
    name: "create_task",
    title: "Create a task",
    description:
      "Creates a task in a project. Without a state it stands in the first one. Look for the project and its people first.",
    scope: "write",
    http: { method: "POST", path: "/projects/{projectId}/tasks" },
    marks: HARMLESS,
    input: z.strictObject({
      projectId: idField("the project"),
      name: taskName,
      stateId: idField("the state")
        .optional()
        .describe("The ID of the state it starts in, from get_project."),
      personId: taskFields.personId.optional(),
      dueOn: taskFields.dueOn.optional(),
      startsOn: taskFields.startsOn.optional(),
      priority: taskFields.priority.optional(),
      plannedHours: taskFields.plannedHours.optional(),
      note: taskFields.note.optional(),
      parts: z
        .array(name)
        .max(WORK_LIMITS.part)
        .optional()
        .describe("The names of its parts, each to be ticked on its own."),
      waitsFor: taskFields.waitsFor.optional(),
      repeat: taskFields.repeat.optional(),
      fileIds: taskFields.fileIds.optional(),
    }),
    output: changedTask,
    async run(ctx, { projectId, name, stateId, parts, ...rest }) {
      const made = unwrap(
        await createTask(
          ctx.studio.db,
          ctx.session,
          { ...fieldsOf(rest), projectId, name, stateId, parts },
          dayOptionsOf(ctx),
        ),
      );
      return afterTask(ctx, made.id, "Task created.");
    },
  }),

  operation({
    ...WORK,
    name: "update_task",
    title: "Change a task",
    description:
      "Changes the fields of a task that are sent, and leaves the others. done: true finishes it, and makes the next one of a task that comes again.",
    scope: "write",
    http: { method: "PATCH", path: "/tasks/{id}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({
      id: idField("the task"),
      revision: revisionField,
      name: taskName.optional(),
      done: z
        .boolean()
        .optional()
        .describe("true: it is done and moves to the last state. false: it is open again."),
      stateId: idField("the state").optional().describe("The ID of the state to move it to, from get_task."),
      personId: taskFields.personId.optional(),
      dueOn: taskFields.dueOn.optional(),
      startsOn: taskFields.startsOn.optional(),
      priority: taskFields.priority.optional(),
      plannedHours: taskFields.plannedHours.optional(),
      note: taskFields.note.optional().describe("The whole new text of what is to do."),
      waitsFor: taskFields.waitsFor.optional(),
      repeat: taskFields.repeat.optional(),
      fileIds: taskFields.fileIds.optional().describe("All files that belong to it from now on."),
    }),
    output: changedTask.extend({
      next: z
        .object({ id: z.uuid().describe("Its ID."), dueOn: z.string().describe("The day it is due.") })
        .nullable()
        .describe("The next task, when one that comes again was finished."),
    }),
    async run(ctx, { id, revision: read, name, done, stateId, ...rest }) {
      const result = saved(
        await updateTask(
          ctx.studio.db,
          ctx.session,
          id,
          { fields: { ...fieldsOf(rest), ...given({ name, done, stateId }) }, revision: numberOf(read) },
          dayOptionsOf(ctx),
        ),
      ) as TaskSaved;
      return { ...(await afterTask(ctx, id, alsoSaid(result))), next: result.next ?? null };
    },
  }),

  operation({
    ...WORK,
    name: "delete_task",
    title: "Delete a task",
    description: "Deletes a task with its parts and comments. undelete_task brings it back for 30 days.",
    scope: "write",
    http: { method: "DELETE", path: "/tasks/{id}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({ id: idField("the task") }),
    output: z.object({ id: z.uuid().describe("The task's ID."), message }),
    async run(ctx, { id }) {
      unwrap(await deleteTask(ctx.studio.db, ctx.session, id, optionsOf(ctx)));
      return { id, message: "Task deleted. It can be brought back for 30 days." };
    },
  }),

  operation({
    ...WORK,
    name: "list_deleted_tasks",
    title: "List the deleted tasks of a project",
    description: "What was deleted from a project in the last 30 days, newest first.",
    scope: "read",
    http: { method: "GET", path: "/projects/{projectId}/deleted-tasks" },
    marks: HARMLESS,
    input: z.strictObject({ projectId: idField("the project") }),
    output: z.object({
      items: z
        .array(
          z.object({
            id: z.uuid().describe("The task's ID."),
            name: z.string().describe("Its name."),
            deletedAt: time,
          }),
        )
        .describe("The deleted tasks."),
    }),
    async run(ctx, { projectId }) {
      await projectOf(ctx, projectId);
      const rows = await deletedTasks(ctx.studio.db, ctx.session, projectId);
      return { items: rows.map((r) => ({ ...r, deletedAt: iso(r.deletedAt) })) };
    },
  }),

  operation({
    ...WORK,
    name: "undelete_task",
    title: "Bring back a deleted task",
    description: "Brings a deleted task back with its parts and comments, in the state it stood in.",
    scope: "write",
    http: { method: "POST", path: "/projects/{projectId}/deleted-tasks/{id}/undelete" },
    marks: HARMLESS,
    input: z.strictObject({ projectId: idField("the project"), id: idField("the task") }),
    output: changedTask,
    async run(ctx, { projectId, id }) {
      const deleted = await deletedTasks(ctx.studio.db, ctx.session, projectId);
      if (!deleted.some((t) => t.id === id))
        throw new OperationError(404, "not_found", WORK_MESSAGES.taskNotFound);
      unwrap(await restoreTask(ctx.studio.db, ctx.session, id, optionsOf(ctx)));
      return afterTask(ctx, id, "The task is back.");
    },
  }),

  operation({
    ...WORK,
    name: "add_task_parts",
    title: "Add parts to a task",
    description:
      "Adds parts at the end of a task, each to be ticked on its own. Send all of them in one call.",
    scope: "write",
    http: { method: "POST", path: "/tasks/{id}/parts" },
    marks: HARMLESS,
    input: z.strictObject({
      id: idField("the task"),
      parts: z.array(name).min(1).max(WORK_LIMITS.part).describe("The names of the new parts."),
    }),
    output: changedTask.extend({
      partIds: z.array(z.uuid()).describe("The IDs of the new parts, in the order they were sent."),
    }),
    async run(ctx, { id, parts }) {
      const { ids } = unwrap(await addParts(ctx.studio.db, ctx.session, id, parts, optionsOf(ctx)));
      const said = ids.length === 1 ? "Part added." : `${ids.length} parts added.`;
      return { ...(await afterTask(ctx, id, said)), partIds: ids };
    },
  }),

  operation({
    ...WORK,
    name: "change_task_part",
    title: "Change a part of a task",
    description: "Ticks a part of a task, opens it again, or gives it another name.",
    scope: "write",
    http: { method: "PATCH", path: "/tasks/{id}/parts/{partId}" },
    marks: HARMLESS,
    input: z.strictObject({
      id: idField("the task"),
      partId: idField("the part").describe("The part's ID, from get_task."),
      done: z.boolean().optional().describe("true: ticks it. false: opens it again."),
      name: name.optional().describe("Its new name."),
    }),
    output: changedTask,
    async run(ctx, { id, partId, done, name }) {
      unwrap(await changePart(ctx.studio.db, ctx.session, id, partId, { done, name }, optionsOf(ctx)));
      return afterTask(ctx, id, "Part changed.");
    },
  }),

  operation({
    ...WORK,
    name: "delete_task_part",
    title: "Delete a part of a task",
    description: "Deletes a part of a task for good.",
    scope: "write",
    http: { method: "DELETE", path: "/tasks/{id}/parts/{partId}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({ id: idField("the task"), partId: idField("the part") }),
    output: changedTask,
    async run(ctx, { id, partId }) {
      unwrap(await deletePart(ctx.studio.db, ctx.session, id, partId, optionsOf(ctx)));
      return afterTask(ctx, id, "Part deleted.");
    },
  }),

  operation({
    ...WORK,
    name: "comment_on_task",
    title: "Comment on a task",
    description:
      "Writes a comment on a task. The person of the task is told, and everybody named in it with @ and their name.",
    scope: "write",
    http: { method: "POST", path: "/tasks/{id}/comments" },
    marks: HARMLESS,
    input: z.strictObject({
      id: idField("the task"),
      text: z.string().min(1).max(WORK_LIMITS.comment).describe("The comment, as plain text."),
    }),
    output: z.object({
      id: z.uuid().describe("The task's ID."),
      commentId: z.uuid().describe("The comment's ID."),
      studioUrl: opensAt,
      message,
    }),
    async run(ctx, { id, text }) {
      const made = unwrap(await addComment(ctx.studio.db, ctx.session, id, text, optionsOf(ctx)));
      const { projectId } = await taskOf(ctx, id);
      return { id, commentId: made.id, studioUrl: taskUrl(ctx, projectId, id), message: "Comment written." };
    },
  }),

  operation({
    ...WORK,
    name: "delete_task_comment",
    title: "Delete a comment on a task",
    description: "Deletes a comment this member wrote on a task.",
    scope: "write",
    http: { method: "DELETE", path: "/tasks/{id}/comments/{commentId}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({ id: idField("the task"), commentId: idField("the comment") }),
    output: z.object({
      id: z.uuid().describe("The task's ID."),
      commentId: z.uuid().describe("The comment's ID."),
      message,
    }),
    async run(ctx, { id, commentId }) {
      unwrap(await deleteComment(ctx.studio.db, ctx.session, id, commentId));
      return { id, commentId, message: "Comment deleted." };
    },
  }),
];
