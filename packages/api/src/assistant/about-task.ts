import type { ChangeField } from "@studio/core/assistant/types";
import { formatInZone } from "@studio/core/blog/time";
import { taskLink } from "@studio/core/work/link";
import type { Repeat } from "@studio/core/work/days";
import { landing } from "@studio/core/work/states";
import { missing, short, shown, tryOut, type Data, type FindTarget, type Reader } from "./about-target";

/**
 * Cards about projects and tasks. Like those about tables, the change is tried in a transaction that is taken back,
 * and the card says what was different then: also the next task of one that comes again, or the tasks that move because
 * their state goes.
 */

export const TASK_LABELS: Record<string, string> = {
  archived: "Archived",
  done: "Done",
  dueOn: "Due",
  parts: "Parts",
  personId: "Who does it",
  plannedHours: "Planned hours",
  priority: "Priority",
  repeat: "Comes again",
  startsOn: "Starts",
  stateId: "State",
  states: "States",
  waitsFor: "Waits for",
};
const L = TASK_LABELS;

type Named = { id: string; name: string };
type Task = Named & {
  state: string;
  done: boolean;
  person: Named | null;
  startsOn: string | null;
  dueOn: string | null;
  priority: "urgent" | "high" | "low" | null;
  plannedHours: number | null;
  repeat: Repeat | null;
  waitsFor: Named | null;
  note: string;
  parts: (Named & { done: boolean })[];
  files: { id: string; name: string | null }[];
  comments: { id: string; text: string }[];
  project: Named;
  revision: string;
};
type Project = Named & {
  app: string | null;
  archived: boolean;
  states: (Named & { done: boolean; tasks: number })[];
  revision: string;
};

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const PRIORITY_WORDS = { urgent: "Urgent", high: "High", low: "Low" };
const dayWords = (day: string | null) =>
  day ? formatInZone(new Date(`${day}T12:00:00Z`), "UTC", "EEEE d MMMM yyyy") : "";
const repeatWords = (repeat: Repeat | null) =>
  !repeat ? "" : repeat.every === 1 ? `Every ${repeat.unit}` : `Every ${repeat.every} ${repeat.unit}s`;

const TASK_PARTS: [string, (task: Task) => string][] = [
  ["Name", (t) => t.name],
  [L.stateId!, (t) => t.state],
  [L.personId!, (t) => t.person?.name ?? ""],
  [L.startsOn!, (t) => dayWords(t.startsOn)],
  [L.dueOn!, (t) => dayWords(t.dueOn)],
  [L.priority!, (t) => (t.priority ? PRIORITY_WORDS[t.priority] : "")],
  [L.plannedHours!, (t) => (t.plannedHours === null ? "" : String(t.plannedHours))],
  [L.repeat!, (t) => repeatWords(t.repeat)],
  [L.waitsFor!, (t) => t.waitsFor?.name ?? ""],
  ["What is to do", (t) => t.note],
  [L.parts!, (t) => t.parts.map((p) => (p.done ? `${p.name} (done)` : p.name)).join("\n")],
  ["Files", (t) => t.files.map((f) => f.name ?? "A file you cannot see").join(", ")],
];

const added = (label: string, after: string): ChangeField => ({ label, ...shown(null, after) });
const changed = (label: string, before: string, after: string): ChangeField[] =>
  before === after ? [] : [{ label, ...shown(before, after) }];
/** What is there of something new, without the empty lines. */
const allOf = (task: Task): ChangeField[] =>
  TASK_PARTS.flatMap(([label, words]) => (words(task) ? [added(label, words(task))] : []));

const readTask = async (r: Reader, id: unknown) => {
  const read = await r.read("get_task", { id });
  return read.ok ? (read.data as unknown as Task) : { error: read.error };
};
const readProject = async (r: Reader, id: unknown) => {
  const read = await r.read("get_project", { id });
  return read.ok ? (read.data as unknown as Project) : { error: read.error };
};
const projectPath = (id: string) => `/tasks/projects/${id}`;

/** For `/tasks/{id}` and what is below it. */
export const taskTarget: FindTarget = async (r, input, operation) => {
  const before = await readTask(r, input.id);
  if ("error" in before) return before;
  const target = {
    item: `"${short(before.name)}" in ${before.project.name}`,
    link: taskLink(before.project.id, before.id),
    before: {},
    // The parts and the comments have no revision of their own.
    revision: "revision" in input ? before.revision : null,
    said: Object.keys(input),
  };
  if (target.revision !== null && target.revision !== input.revision) return target;
  if (operation.name === "delete_task") {
    const { parts, comments } = before;
    const along = [
      ...(parts.length > 0 ? [count(parts.length, "part")] : []),
      ...(comments.length > 0 ? [count(comments.length, "comment")] : []),
    ].join(", ");
    return { ...target, also: along ? [added("Deleted with it", along)] : [] };
  }
  const comment = before.comments.find((c) => c.id === input.commentId);

  const tried = await tryOut(r, operation, input, async (then, answer) => ({
    after: await readTask(then, input.id),
    next: (answer.next as { dueOn: string } | null | undefined) ?? null,
  }));
  if ("error" in tried) return tried;
  const { after, next } = tried;
  if ("error" in after) return after;
  return {
    ...target,
    also: [
      ...TASK_PARTS.flatMap(([label, words]) => changed(label, words(before), words(after))),
      ...(typeof input.text === "string" ? [added("Comment", input.text)] : []),
      ...(comment ? [added("Comment", comment.text)] : []),
      ...(next ? [added("The next one", `Due on ${dayWords(next.dueOn)}`)] : []),
      ...(after.done && !before.done && after.waitsFor
        ? [added("Still open", `${after.waitsFor.name}, and this one waits for it`)]
        : []),
    ],
  };
};

export const newTaskTarget: FindTarget = async (r, input, operation) => {
  const project = await readProject(r, input.projectId);
  if ("error" in project) return project;
  const tried = await tryOut(r, operation, input, async (then, answer) => ({
    after: await readTask(then, answer.id),
  }));
  if ("error" in tried) return tried;
  if ("error" in tried.after) return tried.after;
  return {
    item: `New in ${project.name}`,
    link: projectPath(project.id),
    before: {},
    revision: null,
    said: Object.keys(input),
    also: allOf(tried.after),
  };
};

export const deletedTaskTarget: FindTarget = async (r, input) => {
  const project = await readProject(r, input.projectId);
  if ("error" in project) return project;
  const deleted = await r.read("list_deleted_tasks", { projectId: project.id });
  const task = deleted.ok ? (deleted.data.items as Named[]).find((t) => t.id === input.id) : undefined;
  if (!task) return missing("That deleted task");
  return {
    item: `"${short(task.name)}" in ${project.name}`,
    link: projectPath(project.id),
    before: {},
    revision: null,
  };
};

const appWords = async (r: Reader, slug: string | null) =>
  slug === null ? "Every app" : (((await r.apps()).find((a) => a.slug === slug)?.name as string) ?? slug);
const stateWords = ({ states }: Project) => states.map((s) => s.name).join(", ");

/** Where the tasks of the states go that are left out. */
function movedTasks(before: Project, after: Project): ChangeField[] {
  const kept = after.states.map((s) => s.id);
  const order = before.states.map((s) => s.id);
  return before.states
    .filter((s) => !kept.includes(s.id) && s.tasks > 0)
    .map((s) => {
      const to = after.states.find((x) => x.id === landing(order, kept, s.id))!;
      return added(`Tasks in "${s.name}"`, `${s.tasks}, moved to "${to.name}"`);
    });
}

/** For `/projects/{id}` and what is below it. */
export const projectTarget: FindTarget = async (r, input, operation) => {
  const before = await readProject(r, input.id);
  if ("error" in before) return before;
  const target = {
    item: before.name,
    link: projectPath(before.id),
    before: {},
    revision: "revision" in input ? before.revision : null,
    said: Object.keys(input),
  };
  if (target.revision !== null && target.revision !== input.revision) return target;
  const tried = await tryOut(r, operation, input, async (then) => ({
    after: await readProject(then, input.id),
  }));
  if ("error" in tried) return tried;
  const { after } = tried;
  if ("error" in after) return after;
  const open = before.states.reduce((sum, s) => sum + (s.done ? 0 : s.tasks), 0);
  return {
    ...target,
    also: [
      ...changed("Name", before.name, after.name),
      ...changed("App", await appWords(r, before.app), await appWords(r, after.app)),
      ...changed(L.states!, stateWords(before), stateWords(after)),
      ...movedTasks(before, after),
      ...changed(L.archived!, before.archived ? "Yes" : "No", after.archived ? "Yes" : "No"),
      ...(before.archived !== after.archived && open > 0
        ? [added("Open tasks", `${open}, ${after.archived ? "out of" : "back in"} the lists of everybody`)]
        : []),
    ],
  };
};

export const newProjectTarget: FindTarget = async (r, input, operation) => {
  const tried = await tryOut(r, operation, input, async (then, answer) => ({
    after: await readProject(then, answer.id),
  }));
  if ("error" in tried) return tried;
  const { after } = tried;
  if ("error" in after) return after;
  return {
    item: null,
    link: null,
    before: {} as Data,
    revision: null,
    said: Object.keys(input),
    also: [
      added("Name", after.name),
      added("App", await appWords(r, after.app)),
      added(L.states!, stateWords(after)),
    ],
  };
};
