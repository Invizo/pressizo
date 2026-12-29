import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, media, members, notifications, projects, tasks } from "../db/schema";
import { mediaUsage, usageFor } from "../media/service";
import type { GuardSession } from "../rbac/authorize";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { cleanUpTasks } from "./cleanup";
import { deletedTasks, getTask, myTasks, projectTasks } from "./list";
import { addComment, addParts, changePart, deleteComment, deletePart } from "./parts";
import { archiveProject, updateProject, type Project } from "./projects";
import {
  addWorker,
  aProject,
  aTask,
  MANAGER,
  notices,
  OPTIONS,
  sessionOf,
  set,
  TODAY,
  WORKER,
} from "./testing";
import { createTask, deleteTask, restoreTask, updateTask } from "./tasks";

let fx: AuthFixture;
let ada: GuardSession;
let ben: GuardSession;
let project: Project;
beforeAll(async () => {
  fx = await createAuthFixture();
  ada = sessionOf(fx.ownerId, "Ada", MANAGER);
  ben = sessionOf(await addWorker(fx, "ben@example.com"), "Ben", WORKER);
  await fx.db.insert(apps).values([
    { slug: "gridora", name: "Gridora" },
    { slug: "stackly", name: "Stackly" },
  ]);
});
beforeEach(async () => {
  await fx.db.delete(notifications);
  project = await aProject(fx.db, ada);
});
afterAll(() => fx.close());

const code = (r: { ok: boolean }) => ("code" in r ? r.code : r.ok);
const make = (input: object = {}) =>
  createTask(fx.db, ada, { projectId: project.id, name: "X", ...input }, OPTIONS);
const task = (name: string, more: object = {}) => aTask(fx.db, ada, { projectId: project.id, name, ...more });
const read = async (id: string) => (await getTask(fx.db, ada, id))!;

describe("a task", () => {
  it("keeps everything a member sets", async () => {
    const id = await task("  Send   pictures ", {
      note: "The large ones",
      personId: ben.member.id,
      startsOn: "2027-01-18",
      dueOn: "2027-01-20",
      priority: "high",
      plannedMinutes: 90,
      parts: ["Choose", " ", "Send"],
    });
    expect(await read(id)).toMatchObject({
      name: "Send pictures",
      note: "The large ones",
      stateId: project.states[0]!.id,
      person: { id: ben.member.id, name: "ben@example.com" },
      startsOn: "2027-01-18",
      dueOn: "2027-01-20",
      priority: "high",
      plannedMinutes: 90,
      done: false,
      revision: 1,
      steps: [
        { name: "Choose", done: false },
        { name: "Send", done: false },
      ],
      parts: { done: 0, all: 2 },
    });
  });

  it("is refused with what cannot be", async () => {
    const other = await aProject(fx.db, ada);
    const elsewhere = await aTask(fx.db, ada, { projectId: other.id });
    const cases: [object, string][] = [
      [{ name: " " }, "name_needed"],
      [{ name: "x".repeat(201) }, "name_long"],
      [{ dueOn: "2027-02-30" }, "day_bad"],
      [{ startsOn: "2027-01-20", dueOn: "2027-01-19" }, "start_late"],
      [{ priority: "very" }, "priority_bad"],
      [{ plannedMinutes: -5 }, "hours_bad"],
      [{ repeat: { every: 0, unit: "day" }, dueOn: TODAY }, "repeat_bad"],
      [{ repeat: { every: 1, unit: "week" } }, "repeat_needs_day"],
      [{ stateId: other.states[0]!.id }, "state_gone"],
      [{ personId: project.id }, "person_out"],
      [{ waitsFor: elsewhere }, "waits_gone"],
      [{ mediaIds: [project.id] }, "files_bad"],
      [{ projectId: elsewhere }, "not_found"],
    ];
    for (const [input, want] of cases) expect([input, code(await make(input))]).toEqual([input, want]);
    expect((await projectTasks(fx.db, ada, project.id)).tasks).toEqual([]);
  });

  it("goes only to somebody who can open it", async () => {
    const viewer = await fx.addMember("viewer@example.com");
    expect(code(await make({ personId: viewer }))).toBe("person_out");
    const guard = sessionOf(ben.member.id, "Ben", ["blog.view"]);
    expect(code(await createTask(fx.db, guard, { projectId: project.id, name: "X" }, OPTIONS))).toBe(
      "not_found",
    );
  });

  it("holds files that its member may use, and says when one is gone", async () => {
    const file = async (appSlug: string | null, fileName: string) =>
      (
        await fx.db
          .insert(media)
          .values({ appSlug, fileName, storageKey: fileName, mimeType: "image/png", sizeBytes: 1 })
          .returning({ id: media.id })
      )[0]!.id;
    const [mine, theirs] = [await file("gridora", "a.png"), await file("stackly", "b.png")];
    const near = sessionOf(ben.member.id, "Ben", WORKER, ["gridora"]);
    const id = await task("With files", { mediaIds: [mine] });
    const add = (who: GuardSession, mediaIds: string[]) =>
      updateTask(fx.db, who, id, { fields: { mediaIds } }, OPTIONS);
    expect(code(await add(near, [mine, theirs]))).toBe("files_bad");
    expect(code(await add(ada, [mine, theirs]))).toBe(true);
    // What somebody else added stays when a member changes the list who does not see it.
    expect(code(await add(near, [theirs]))).toBe(true);
    expect((await getTask(fx.db, near, id))!.files).toEqual([{ id: theirs, file: null }]);
    expect((await read(id)).files).toMatchObject([{ id: theirs, file: { name: "b.png" } }]);
  });

  it("is named by its files as a place of use, and never keeps one from being deleted", async () => {
    const [file] = await fx.db
      .insert(media)
      .values({ fileName: "plan.png", storageKey: "plan", mimeType: "image/png", sizeBytes: 1 })
      .returning();
    const shop = await aProject(fx.db, ada, { appSlug: "stackly" });
    await task("Open to all", { mediaIds: [file!.id] });
    await aTask(fx.db, ada, { projectId: shop.id, name: "In the shop", mediaIds: [file!.id] });
    const usage = await mediaUsage(fx.db, file!);
    expect(usage.blocking).toEqual([]);
    const near = sessionOf(ben.member.id, "Ben", WORKER, ["gridora"]);
    expect(await usageFor(fx.db, near, usage)).toMatchObject({
      items: [{ kind: "task", label: "Open to all" }],
      elsewhere: 1,
    });
    const viewer = sessionOf(ben.member.id, "Ben", ["blog.view"]);
    expect(await usageFor(fx.db, viewer, usage)).toMatchObject({ items: [], elsewhere: 2 });
  });
});

describe("two members at once", () => {
  it("overwrite nothing: the second one is told, and other fields are saved", async () => {
    const id = await task("Shared", { dueOn: "2027-01-20" });
    const change = (who: GuardSession, change: Parameters<typeof updateTask>[3]) =>
      updateTask(fx.db, who, id, change, OPTIONS);
    expect(
      await change(ben, { fields: { dueOn: "2027-01-22" }, was: { dueOn: "2027-01-20" } }),
    ).toMatchObject({
      ok: true,
    });
    const late = await change(ada, { fields: { dueOn: "2027-01-25" }, was: { dueOn: "2027-01-20" } });
    expect(code(late)).toBe("changed");
    expect(code(await change(ada, { fields: { name: "Renamed" }, was: { name: "Shared" } }))).toBe(true);
    expect(await read(id)).toMatchObject({ name: "Renamed", dueOn: "2027-01-22", revision: 3 });
    // A tool sends the number instead.
    expect(code(await change(ada, { fields: { name: "Tool" }, revision: 2 }))).toBe("changed");
    expect(code(await change(ada, { fields: { name: "Tool" }, revision: 3 }))).toBe(true);
  });

  it("at the same moment: one is saved and the other told", async () => {
    const id = await task("Raced");
    const results = await Promise.all(
      [ada, ben].map((who) =>
        updateTask(fx.db, who, id, { fields: { note: who.member.name }, was: { note: "" } }, OPTIONS),
      ),
    );
    expect(results.map(code).sort()).toEqual(["changed", true]);
  });
});

describe("states, people and days", () => {
  it("stand in the history with who changed them, and are done in the last state", async () => {
    const id = await task("Moved");
    const [, work, done] = project.states;
    await set(fx.db, ben, id, { stateId: work!.id, personId: ada.member.id, dueOn: "2027-01-20" });
    expect(await read(id)).toMatchObject({ done: false });
    await set(fx.db, ada, id, { stateId: done!.id });
    const now = await read(id);
    expect(now).toMatchObject({ done: true, revision: 3 });
    expect(
      now.history.map(({ kind, by, ...h }) => [kind, by, "before" in h && h.before, "after" in h && h.after]),
    ).toEqual(
      expect.arrayContaining([
        ["state", "owner@example.com", "In work", "Done"],
        ["state", "ben@example.com", "To do", "In work"],
        ["person", "ben@example.com", null, "owner@example.com"],
        ["due", "ben@example.com", null, "2027-01-20"],
        ["made", "owner@example.com", null, null],
      ]),
    );
    await set(fx.db, ada, id, { done: false });
    expect(await read(id)).toMatchObject({ done: false, stateId: project.states[0]!.id });
  });

  it("tell somebody who gets a task, and not oneself", async () => {
    const id = await task("Write the text", { personId: ben.member.id });
    expect(await notices(fx.db, ben.member.id)).toEqual([
      'task.given: Ada gave you "Write the text" in "New website".',
    ]);
    await set(fx.db, ben, id, { personId: ada.member.id });
    await set(fx.db, ada, id, { personId: null });
    await task("Mine", { personId: ada.member.id });
    expect(await notices(fx.db, ada.member.id)).toEqual([
      'task.given: Ben gave you "Write the text" in "New website".',
    ]);
  });
});

describe("a deleted task", () => {
  it("can be brought back for 30 days, with everything in it", async () => {
    const id = await task("Gone", { parts: ["One"] });
    await deleteTask(fx.db, ada, id, { now: new Date("2027-01-01T10:00:00Z") });
    expect(await getTask(fx.db, ada, id)).toBeNull();
    expect((await projectTasks(fx.db, ada, project.id)).tasks).toEqual([]);
    expect((await deletedTasks(fx.db, ada, project.id)).map((t) => t.name)).toEqual(["Gone"]);
    await cleanUpTasks(fx.db, new Date("2027-01-31T09:00:00Z"));
    expect(await restoreTask(fx.db, ben, id)).toEqual({ ok: true, projectId: project.id });
    expect((await read(id)).steps).toHaveLength(1);
    expect(code(await restoreTask(fx.db, ben, id))).toBe("not_deleted");

    await deleteTask(fx.db, ada, id, { now: new Date("2027-01-01T10:00:00Z") });
    await cleanUpTasks(fx.db, new Date("2027-01-31T11:00:00Z"));
    expect(code(await restoreTask(fx.db, ben, id))).toBe("not_deleted");
  });

  it("comes back while somebody changes the states of its project, and neither stops the other", async () => {
    const id = await task("Gone");
    await deleteTask(fx.db, ada, id);
    let back: Promise<unknown> | undefined;
    await fx.db.transaction(async (tx) => {
      await tx.select().from(projects).where(eq(projects.id, project.id)).for("update");
      back = restoreTask(fx.db, ben, id).catch((error: unknown) => error);
      await new Promise((resolve) => setTimeout(resolve, 200));
      await tx.update(tasks).set({ updatedAt: new Date() }).where(eq(tasks.id, id));
    });
    expect(await back).toEqual({ ok: true, projectId: project.id });
  });
});

describe("a project that was put away", () => {
  it("takes no new task, and says what to do first", async () => {
    await archiveProject(fx.db, ada, project.id, true);
    expect(code(await make())).toBe("archived");
    await archiveProject(fx.db, ada, project.id, false);
    expect(code(await make())).toBe(true);
  });
});

describe("somebody who cannot open the project any more", () => {
  const moveAway = async () => {
    const id = await addWorker(fx, `kim.${project.id}@example.com`);
    const kim = sessionOf(id, "Kim");
    const first = await task("Interview");
    await task("Text", { waitsFor: first, personId: id });
    const weekly = await task("Call", { personId: id, dueOn: TODAY, repeat: { every: 1, unit: "week" } });
    await fx.db
      .update(members)
      .set({ appScope: ["stackly"] })
      .where(eq(members.id, id));
    expect(code(await updateProject(fx.db, ada, project.id, { appSlug: "gridora", revision: 1 }))).toBe(true);
    await fx.db.delete(notifications);
    return { kim, first, weekly };
  };

  it("hears nothing about what they waited for", async () => {
    const { kim, first } = await moveAway();
    await set(fx.db, ada, first, { done: true });
    expect(await notices(fx.db, kim.member.id)).toEqual([]);
  });

  it("is not given the next one of a task that comes again", async () => {
    const { weekly } = await moveAway();
    const { next } = await set(fx.db, ada, weekly, { done: true });
    expect((await read(next!.id)).person).toBeNull();
  });
});

describe("parts and comments", () => {
  it("are ticked, renamed and taken away", async () => {
    const id = await task("Parts");
    const added = await addParts(fx.db, ada, id, ["First", "Second"]);
    const [one, two] = (added as { ids: string[] }).ids as [string, string];
    await changePart(fx.db, ben, id, one, { done: true, name: "The first" });
    await deletePart(fx.db, ben, id, two);
    expect(await read(id)).toMatchObject({
      steps: [{ id: one, name: "The first", done: true }],
      revision: 4,
    });
    expect(code(await changePart(fx.db, ada, id, two, { done: true }))).toBe("part_gone");
    const other = await task("Other");
    expect(code(await changePart(fx.db, ada, other, one, { done: false }))).toBe("part_gone");
    expect(code(await addParts(fx.db, ada, id, [" "]))).toBe("part_needed");
  });

  it("tell who is named and the person of the task, and only the writer deletes one", async () => {
    const cleo = await addWorker(fx, "cleo@example.com");
    const id = await task("Talk", { personId: cleo });
    await fx.db.delete(notifications);
    const made = await addComment(fx.db, ada, id, "Is it right, @ben@example.com?");
    expect(await notices(fx.db, ben.member.id)).toEqual(['task.mention: Ada mentioned you in "Talk".']);
    expect(await notices(fx.db, cleo)).toEqual(['task.comment: Ada commented in "Talk".']);
    const comment = (await read(id)).history.find((h) => h.kind === "comment")!;
    expect(comment).toMatchObject({ text: "Is it right, @ben@example.com?", mine: true });
    const commentId = (made as { id: string }).id;
    expect(code(await deleteComment(fx.db, ben, id, commentId))).toBe("comment_gone");
    expect(code(await deleteComment(fx.db, ada, id, commentId))).toBe(true);
    expect(code(await addComment(fx.db, ada, id, "  "))).toBe("text_needed");
  });
});

describe("a task that waits for another", () => {
  it("comes up in My tasks two days before its own day, and its person is told when it can start", async () => {
    const eve = sessionOf(await addWorker(fx, "eve@example.com"), "Eve");
    const first = await task("Interview");
    const near = await task("Near", { waitsFor: first, personId: eve.member.id, dueOn: "2027-01-17" });
    const far = await task("Far", { waitsFor: first, personId: eve.member.id, dueOn: "2027-01-18" });
    await task("No day", { waitsFor: first, personId: eve.member.id });
    const mine = await myTasks(fx.db, eve, TODAY);
    expect(mine.tasks.map((t) => [t.name, t.waitsFor?.name])).toEqual([["Near", "Interview"]]);
    expect(mine.waiting).toBe(2);
    expect((await myTasks(fx.db, eve, TODAY, { waiting: true })).tasks).toHaveLength(3);
    await fx.db.delete(notifications);
    await set(fx.db, ada, first, { done: true });
    expect((await myTasks(fx.db, eve, TODAY)).tasks).toHaveLength(3);
    expect((await notices(fx.db, eve.member.id)).sort()).toEqual([
      'task.turn: "Far" can start: "Interview" is done.',
      'task.turn: "Near" can start: "Interview" is done.',
      'task.turn: "No day" can start: "Interview" is done.',
    ]);
    expect((await read(far)).waitsFor).toBeNull();
    // Deleting what others wait for lets them go too.
    await set(fx.db, ada, first, { done: false });
    expect((await read(near)).waitsFor).toEqual({ id: first, name: "Interview" });
    await deleteTask(fx.db, ada, first);
    expect((await read(near)).waitsFor).toBeNull();
  });

  it("moves when somebody moves it, and says what is still open", async () => {
    const first = await task("Interview");
    const second = await task("Text", { waitsFor: first });
    expect(await set(fx.db, ada, second, { done: true })).toMatchObject({ waited: "Interview" });
    expect((await read(second)).done).toBe(true);
  });

  it("is refused in a circle of any length, with the names", async () => {
    for (const length of [1, 2, 3, 11]) {
      const ids: string[] = [];
      for (let i = 0; i < length; i++) ids.push(await task(`T${i}`, i > 0 ? { waitsFor: ids[i - 1] } : {}));
      const closed = await updateTask(fx.db, ada, ids[0]!, { fields: { waitsFor: ids.at(-1)! } }, OPTIONS);
      expect([length, code(closed)]).toEqual([length, length === 1 ? "waits_self" : "circle"]);
      if (length === 3)
        expect(closed).toMatchObject({
          message: 'They would wait for each other: "T0" waits for "T2" waits for "T1" waits for "T0".',
        });
    }
  });

  it("is refused when two members close a circle at the same moment", async () => {
    const [a, b] = [await task("A"), await task("B")];
    const wait = (id: string, waitsFor: string) =>
      updateTask(fx.db, ada, id, { fields: { waitsFor } }, OPTIONS);
    expect((await Promise.all([wait(a, b), wait(b, a)])).map(code).sort()).toEqual(["circle", true]);
  });
});

describe("a task that comes again", () => {
  const weekly = { repeat: { every: 1, unit: "week" }, dueOn: "2027-01-11" };
  const next = async (from: string) =>
    (await fx.db.select().from(tasks).where(eq(tasks.madeFrom, from)))[0] ?? null;

  it("is due one week after its day when it is done late, with the same person, parts and hours", async () => {
    const id = await task("Plan the week", {
      ...weekly,
      startsOn: "2027-01-09",
      personId: ben.member.id,
      plannedMinutes: 30,
      parts: ["Look", "Write"],
    });
    const { steps } = await read(id);
    await changePart(fx.db, ada, id, steps[0]!.id, { done: true });
    const saved = await set(fx.db, ada, id, { done: true }, "2027-01-13");
    expect(saved.next).toMatchObject({ dueOn: "2027-01-18" });
    expect(await read(saved.next!.id)).toMatchObject({
      name: "Plan the week",
      startsOn: "2027-01-16",
      person: { id: ben.member.id },
      plannedMinutes: 30,
      repeat: { every: 1, unit: "week" },
      stateId: project.states[0]!.id,
      done: false,
      steps: [
        { name: "Look", done: false },
        { name: "Write", done: false },
      ],
    });
  });

  it("goes back to the end of a longer month", async () => {
    let id = await task("Invoices", { repeat: { every: 1, unit: "month" }, dueOn: "2027-01-31" });
    const days: string[] = [];
    for (let i = 0; i < 3; i++) {
      const saved = await set(fx.db, ada, id, { done: true });
      days.push(saved.next!.dueOn);
      id = saved.next!.id;
    }
    expect(days).toEqual(["2027-02-28", "2027-03-31", "2027-04-30"]);
  });

  it("is taken back with the one it came from, unless somebody has worked on it", async () => {
    const id = await task("Post", weekly);
    await set(fx.db, ada, id, { done: true });
    expect(await next(id)).not.toBeNull();
    await set(fx.db, ada, id, { done: false });
    expect(await next(id)).toBeNull();

    for (const work of [
      (n: string) => set(fx.db, ben, n, { note: "Begun" }),
      (n: string) => addComment(fx.db, ben, n, "Begun"),
    ]) {
      await set(fx.db, ada, id, { done: true });
      const made = (await next(id))!;
      await work(made.id);
      await set(fx.db, ada, id, { done: false });
      expect((await next(id))!.id).toBe(made.id);
      // Done once more: there is one next task and not two.
      expect((await set(fx.db, ada, id, { done: true })).next).toBeUndefined();
      await fx.db.delete(tasks).where(eq(tasks.id, made.id));
      await set(fx.db, ada, id, { done: false });
    }
  });

  it("stands for itself when it is brought back beside another next one", async () => {
    const id = await task("Post", weekly);
    const first = (await set(fx.db, ada, id, { done: true })).next!.id;
    await deleteTask(fx.db, ada, first);
    await set(fx.db, ada, id, { done: false });
    const second = (await set(fx.db, ada, id, { done: true })).next!.id;
    expect(code(await restoreTask(fx.db, ada, first))).toBe(true);
    expect((await next(id))!.id).toBe(second);
  });

  it("keeps its day as long as it repeats", async () => {
    const id = await task("Post", weekly);
    expect(code(await updateTask(fx.db, ada, id, { fields: { dueOn: null } }, OPTIONS))).toBe(
      "repeat_needs_day",
    );
    expect(await set(fx.db, ada, id, { dueOn: null, repeat: null })).toMatchObject({ ok: true });
    expect((await set(fx.db, ada, id, { done: true })).next).toBeUndefined();
  });
});

describe("my tasks", () => {
  it("stand in the order of their days, those without one at the end", async () => {
    const cleo = sessionOf(await addWorker(fx, "dora@example.com"), "Dora");
    const mine = { personId: cleo.member.id };
    await task("None", mine);
    await task("Next", { ...mine, dueOn: "2027-01-16" });
    await task("Today", { ...mine, dueOn: TODAY });
    await task("Today, urgent", { ...mine, dueOn: TODAY, priority: "urgent" });
    await task("Late", { ...mine, dueOn: "2027-01-02" });
    await task("Somebody else", { dueOn: TODAY });
    const { tasks: list } = await myTasks(fx.db, cleo, TODAY);
    expect(list.map((t) => t.name)).toEqual(["Late", "Today, urgent", "Today", "Next", "None"]);
    expect(list[0]).toMatchObject({
      project: { id: project.id, name: "New website", app: null },
      state: "To do",
    });
  });
});

it("a list of many done tasks says how many it leaves out", async () => {
  const done = project.states.at(-1)!.id;
  await fx.db.insert(tasks).values(
    Array.from({ length: 53 }, (_, i) => ({
      projectId: project.id,
      stateId: done,
      name: `Old ${i}`,
      doneAt: new Date(2027, 0, 1, 0, i),
    })),
  );
  const some = await projectTasks(fx.db, ada, project.id);
  expect([some.tasks.length, some.tasks[0]!.name, some.moreDone]).toEqual([50, "Old 52", 3]);
  const all = await projectTasks(fx.db, ada, project.id, { allDone: true });
  expect([all.tasks.length, all.moreDone]).toEqual([53, 0]);
});
