import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activityLog, apps } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { deletedTasks, getTask, myTasks, projectTasks, searchWork, taskDays } from "./list";
import { archiveProject, createProject, getProject, listProjects, updateProject } from "./projects";
import { addWorker, aProject, aTask, MANAGER, sessionOf, set, TODAY, WORKER } from "./testing";
import { deleteTask, restoreTask, updateTask } from "./tasks";

let fx: AuthFixture;
let ada: GuardSession;
let ben: GuardSession;
beforeAll(async () => {
  fx = await createAuthFixture();
  ada = sessionOf(fx.ownerId, "Ada", MANAGER);
  ben = sessionOf(await addWorker(fx, "ben@example.com"), "Ben", WORKER, ["gridora"]);
  await fx.db.insert(apps).values([
    { slug: "gridora", name: "Gridora" },
    { slug: "stackly", name: "Stackly" },
  ]);
});
afterAll(() => fx.close());

const code = (r: { ok: boolean }) => ("code" in r ? r.code : r.ok);
const names = async (who: GuardSession) => (await listProjects(fx.db, who, TODAY)).map((p) => p.name);

describe("a project", () => {
  it("starts with one of three sets of states, or with states of the team's own", async () => {
    const simple = await aProject(fx.db, ada, { name: "Office" });
    expect(simple.states.map((s) => s.name)).toEqual(["To do", "In work", "Done"]);
    const client = await aProject(fx.db, ada, { name: "Shop", states: "client", appSlug: "gridora" });
    expect(client.states.map((s) => s.name)).toEqual(["To do", "In work", "With the client", "Done"]);
    expect(client.app).toEqual({ slug: "gridora", name: "Gridora" });
    const own = await aProject(fx.db, ada, { name: "Own", states: [" Open  now ", "Closed"] });
    expect(own.states.map((s) => [s.name, s.done])).toEqual([
      ["Open now", false],
      ["Closed", true],
    ]);
  });

  it("is refused without a name, with one state, or for an app nobody has", async () => {
    const make = (input: object) => createProject(fx.db, ada, { name: "X", ...input });
    expect(code(await make({ name: "  " }))).toBe("name_needed");
    expect(code(await make({ states: ["Done"] }))).toBe("state_count");
    expect(code(await make({ states: Array.from({ length: 13 }, (_, i) => `S${i}`) }))).toBe("state_count");
    expect(code(await make({ states: ["Open", "", "Done"] }))).toBe("state_name");
    expect(code(await make({ states: ["Open", "open", "Done"] }))).toBe("state_twice");
    expect(code(await make({ appSlug: "nobody" }))).toBe("app_not_found");
  });

  it("is made and changed only by who manages projects, for apps they reach", async () => {
    expect(code(await createProject(fx.db, ben, { name: "X" }))).toBe("forbidden");
    const project = await aProject(fx.db, ada, { appSlug: "gridora" });
    expect(code(await updateProject(fx.db, ben, project.id, { name: "Y", revision: 1 }))).toBe("forbidden");
    expect(code(await archiveProject(fx.db, ben, project.id, true))).toBe("forbidden");
    const lead = sessionOf(ben.member.id, "Ben", MANAGER, ["gridora"]);
    expect(code(await createProject(fx.db, lead, { name: "X", appSlug: "stackly" }))).toBe("app_not_found");
    expect(code(await updateProject(fx.db, lead, project.id, { appSlug: "stackly", revision: 1 }))).toBe(
      "app_not_found",
    );
    // Managing alone opens nothing: it is a part of working on tasks.
    const noTasks = sessionOf(fx.ownerId, "Ada", ["marketing.manage"]);
    expect(code(await createProject(fx.db, noTasks, { name: "X" }))).toBe("forbidden");
    expect(await getProject(fx.db, noTasks, project.id)).toBeNull();
    expect(await listProjects(fx.db, noTasks, TODAY)).toEqual([]);
  });

  it("of the whole team is changed by who works on all apps, or made it", async () => {
    const lead = sessionOf(ben.member.id, "Ben", MANAGER, ["gridora"]);
    const everybodys = await aProject(fx.db, ada, { name: "Office" });
    expect((await getProject(fx.db, lead, everybodys.id))!.changeable).toBe(false);
    for (const change of [{ name: "Mine" }, { appSlug: "gridora" }, { states: [{ name: "A" }] }])
      expect(code(await updateProject(fx.db, lead, everybodys.id, { ...change, revision: 1 }))).not.toBe(
        true,
      );
    expect(code(await updateProject(fx.db, lead, everybodys.id, { name: "Mine", revision: 1 }))).toBe(
      "whole_team",
    );
    expect(code(await archiveProject(fx.db, lead, everybodys.id, true))).toBe("whole_team");
    expect(await getProject(fx.db, ada, everybodys.id)).toMatchObject({
      name: "Office",
      app: null,
      archived: false,
      changeable: true,
    });

    const own = await aProject(fx.db, lead, { name: "Ben's" });
    expect(own.changeable).toBe(true);
    expect(code(await updateProject(fx.db, lead, own.id, { name: "Ben's own", revision: 1 }))).toBe(true);
    const ofApp = await aProject(fx.db, ada, { appSlug: "gridora" });
    expect(code(await archiveProject(fx.db, lead, ofApp.id, true))).toBe(true);
    expect(code(await archiveProject(fx.db, lead, ofApp.id, false))).toBe(true);
  });

  it("is not overwritten with an older one", async () => {
    const { id } = await aProject(fx.db, ada);
    expect(await updateProject(fx.db, ada, id, { name: "First", revision: 1 })).toEqual({
      ok: true,
      revision: 2,
    });
    expect(code(await updateProject(fx.db, ada, id, { name: "Second", revision: 1 }))).toBe("changed");
    expect((await getProject(fx.db, ada, id))!.name).toBe("First");
  });
});

describe("projects of other apps", () => {
  it("are found by no way: list, search, address, my tasks, calendar", async () => {
    const other = await aProject(fx.db, ada, { name: "Hidden project", appSlug: "stackly" });
    const mine = await aProject(fx.db, ada, { name: "Open project", appSlug: "gridora" });
    const all = await aProject(fx.db, ada, { name: "Team project" });
    const hidden = await aTask(fx.db, ada, { projectId: other.id, name: "Hidden task", dueOn: TODAY });
    await aTask(fx.db, ada, { projectId: mine.id, name: "Seen task", dueOn: TODAY });
    // Ben had it before the project went to an app they do not work on.
    const moved = await aProject(fx.db, ada, { name: "Moved project" });
    await aTask(fx.db, ada, { projectId: moved.id, name: "Moved task", personId: ben.member.id });
    await updateProject(fx.db, ada, moved.id, { appSlug: "stackly", revision: 1 });

    const list = await names(ben);
    expect(list).toEqual(expect.arrayContaining(["Open project", "Team project"]));
    expect(list).not.toEqual(expect.arrayContaining(["Hidden project"]));
    expect(await getProject(fx.db, ben, other.id)).toBeNull();
    expect(await getTask(fx.db, ben, hidden)).toBeNull();
    expect(await projectTasks(fx.db, ben, other.id)).toEqual({ tasks: [], moreDone: 0 });
    expect(await deletedTasks(fx.db, ben, other.id)).toEqual([]);
    expect((await myTasks(fx.db, ben, TODAY)).tasks).toEqual([]);
    const found = await searchWork(fx.db, ben, "hidden", 5);
    expect(found).toEqual({ projects: [], tasks: [] });
    expect((await searchWork(fx.db, ben, "project", 9)).projects.map((p) => p.id)).toEqual(
      expect.arrayContaining([mine.id, all.id]),
    );
    const days = await taskDays(fx.db, ben, { from: TODAY, to: TODAY });
    expect(days.tasks.map((t) => t.name)).toEqual(["Seen task"]);
    const elsewhere = await taskDays(fx.db, ben, { from: TODAY, to: TODAY, app: "stackly" });
    expect(elsewhere.tasks).toEqual([]);

    expect(code(await updateTask(fx.db, ben, hidden, { fields: { name: "X" } }, { today: TODAY }))).toBe(
      "not_found",
    );
    expect(code(await deleteTask(fx.db, ben, hidden))).toBe("not_found");
    await deleteTask(fx.db, ada, hidden);
    expect(code(await restoreTask(fx.db, ben, hidden))).toBe("not_deleted");
  });
});

describe("the list of projects", () => {
  it("counts what is done and late, and names what comes next", async () => {
    const { id, states } = await aProject(fx.db, ada, { name: "Counted" });
    const task = (name: string, more = {}) => aTask(fx.db, ada, { projectId: id, name, ...more });
    const first = await task("Late", { dueOn: "2027-01-14" });
    await task("Waits", { dueOn: "2027-01-10", waitsFor: first });
    await task("No day");
    await task("Finished", { dueOn: "2027-01-01", stateId: states.at(-1)!.id });
    await deleteTask(fx.db, ada, await task("Deleted", { dueOn: "2027-01-02" }));
    const line = (await listProjects(fx.db, ada, TODAY)).find((p) => p.id === id)!;
    expect(line).toMatchObject({ tasks: 4, done: 1, late: 2 });
    expect(line.next).toEqual({ id: first, name: "Late", dueOn: "2027-01-14" });
  });

  it("leaves out archived ones, whose tasks leave My tasks until it comes back", async () => {
    const { id } = await aProject(fx.db, ada, { name: "Old one" });
    await aTask(fx.db, ada, { projectId: id, name: "Rest", personId: ada.member.id, dueOn: TODAY });
    const mine = async () => (await myTasks(fx.db, ada, TODAY)).tasks.map((t) => t.name);
    expect(await mine()).toContain("Rest");
    await archiveProject(fx.db, ada, id, true);
    expect(await names(ada)).not.toContain("Old one");
    expect((await listProjects(fx.db, ada, TODAY, { archived: true })).map((p) => p.name)).toEqual([
      "Old one",
    ]);
    expect(await mine()).not.toContain("Rest");
    await archiveProject(fx.db, ada, id, false);
    expect(await names(ada)).toContain("Old one");
    expect(await mine()).toContain("Rest");
    const log = await fx.db.select().from(activityLog).where(eq(activityLog.targetId, id));
    expect(log.map((l) => l.action)).toEqual(["project.created", "project.archived", "project.unarchived"]);
  });
});

describe("the states of a project", () => {
  it("can be renamed, added, moved and removed, and tasks land at the state before", async () => {
    const { id, states } = await aProject(fx.db, ada, { states: "software" });
    const [ideas, next, work, testing, done] = states.map((s) => s.id) as [
      string,
      string,
      string,
      string,
      string,
    ];
    const task = await aTask(fx.db, ada, { projectId: id, stateId: testing });
    const gone = await aTask(fx.db, ada, { projectId: id, stateId: ideas });
    await deleteTask(fx.db, ada, gone);
    const saved = await updateProject(fx.db, ada, id, {
      revision: 1,
      states: [
        { id: work, name: "Doing" },
        { name: "Review" },
        { id: next, name: "Next" },
        { id: done, name: "Live" },
      ],
    });
    expect(saved).toEqual({ ok: true, revision: 2 });
    const after = (await getProject(fx.db, ada, id))!;
    expect(after.states.map((s) => [s.name, s.done])).toEqual([
      ["Doing", false],
      ["Review", false],
      ["Next", false],
      ["Live", true],
    ]);
    const moved = (await getTask(fx.db, ada, task))!;
    expect(moved.stateId).toBe(work);
    expect(moved.history.find((h) => h.kind === "state")).toMatchObject({
      before: "Testing",
      after: "Doing",
    });
    // A deleted task has a state again when it comes back.
    await restoreTask(fx.db, ada, gone);
    expect((await getTask(fx.db, ada, gone))!.stateId).toBe(work);
  });

  it("keep the one for what is done as the last", async () => {
    const { id, states } = await aProject(fx.db, ada);
    const [todo, , done] = states;
    const change = (wanted: { id?: string; name: string }[]) =>
      updateProject(fx.db, ada, id, { states: wanted, revision: 1 });
    expect(code(await change([done!, todo!]))).toBe("done_last");
    expect(code(await change([todo!, { name: "Closed" }]))).toBe("done_last");
    expect(code(await change([todo!, todo!, done!]))).toBe("state_twice");
    expect(code(await change([{ id: fx.ownerId, name: "Other" }, done!]))).toBe("state_unknown");
    expect(code(await change([{ id: todo!.id, name: " " }, done!]))).toBe("state_name");
    expect((await getProject(fx.db, ada, id))!.states).toEqual(states);
  });

  it("stay as they are for the tasks when only the name changes", async () => {
    const project = await aProject(fx.db, ada);
    const task = await aTask(fx.db, ada, { projectId: project.id });
    await set(fx.db, ada, task, { done: true });
    await updateProject(fx.db, ada, project.id, { name: "Other", revision: 1 });
    expect((await getTask(fx.db, ada, task))!.done).toBe(true);
  });
});
