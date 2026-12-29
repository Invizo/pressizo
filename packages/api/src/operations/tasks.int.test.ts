import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { projects, rateLimitCounters } from "@studio/core/db/schema";
import { addDays } from "@studio/core/work/days";
import { todayIn } from "@studio/core/blog/time";
import { assistantCaller } from "../assistant/caller";
import { mentionable } from "../assistant/mentions";
import { createStudioFixture, type StudioFixture } from "../testing/fixture";

let fx: StudioFixture;
let full: string;
let reading: string;
let limited: string;
let writer: Awaited<ReturnType<StudioFixture["token"]>>;
let assistant: Awaited<ReturnType<StudioFixture["assistant"]>>;
let today: string;

beforeAll(async () => {
  fx = await createStudioFixture();
  full = (await fx.token({ scopes: ["read", "write"] })).token;
  reading = (await fx.token({ scopes: ["read"] })).token;
  writer = await fx.token({ role: "writer", scopes: ["read", "write"] });
  limited = (await fx.token({ role: "writer", scopes: ["read", "write"], memberApps: ["other-app"] })).token;
  assistant = await fx.assistant("owner");
  today = todayIn(fx.studio.timeZone, fx.studio.now());
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.auth.db.delete(projects);
  await fx.auth.db.delete(rateLimitCounters);
});

const refused = async (token: string, name: string, input: unknown) => {
  const result = await fx.call(token, name, input);
  if (result.ok) throw new Error(`${name} was not refused`);
  return { status: result.status, code: result.error.code, message: result.error.message };
};
type State = { id: string; name: string; done: boolean; tasks: number };
const project = async (input: object = {}) => {
  const { id } = await fx.ok(full, "create_project", { name: "Acme", ...input });
  const read = await fx.ok(reading, "get_project", { id });
  return { id: id as string, states: read.states as State[], revision: read.revision as string };
};
const task = async (projectId: string, input: object = {}) =>
  (await fx.ok(full, "create_task", { projectId, name: "Draw the home page", ...input })) as {
    id: string;
    revision: string;
    studioUrl: string;
  };
const names = async (name: string, input: object = {}, token = reading) =>
  (await fx.ok(token, name, input)).items.map((t: { name: string }) => t.name);

describe("projects and tasks for connected tools", () => {
  it("are made, read, changed and finished", async () => {
    const { id: projectId, states } = await project({ states: ["Ideas", "Next", "Done"] });
    expect(states.map((s) => s.name)).toEqual(["Ideas", "Next", "Done"]);
    const { id, revision, studioUrl } = await task(projectId, {
      personId: writer.memberId,
      dueOn: addDays(today, -2),
      startsOn: addDays(today, -4),
      priority: "high",
      plannedHours: 1.5,
      note: "Two drafts",
      parts: ["Phone", "Desktop"],
      repeat: { every: 1, unit: "week" },
    });
    expect(studioUrl).toMatch(new RegExp(`/tasks/projects/${projectId}\\?task=${id}$`));
    const read = await fx.ok(reading, "get_task", { id });
    expect(read).toMatchObject({
      name: "Draw the home page",
      state: "Ideas",
      done: false,
      person: { id: writer.memberId },
      daysLate: 2,
      priority: "high",
      plannedHours: 1.5,
      note: "Two drafts",
      parts: [
        { name: "Phone", done: false },
        { name: "Desktop", done: false },
      ],
      repeat: { every: 1, unit: "week" },
      project: { id: projectId, name: "Acme", app: null },
      revision,
    });
    expect(read.history).toEqual([expect.objectContaining({ what: "made" })]);

    const done = await fx.ok(full, "update_task", { id, revision, done: true, plannedHours: null });
    expect(done).toMatchObject({
      message: `Task changed. The next one is due on ${addDays(today, 5)}.`,
      next: { dueOn: addDays(today, 5) },
    });
    expect(await fx.ok(reading, "get_task", { id })).toMatchObject({
      state: "Done",
      done: true,
      daysLate: 0,
      plannedHours: null,
      note: "Two drafts",
    });
    expect(await fx.ok(reading, "list_projects")).toMatchObject({
      items: [{ name: "Acme", tasks: 2, done: 1, late: 0, next: { id: done.next.id } }],
    });
    const again = await fx.ok(reading, "get_project", { id: projectId });
    expect(again.states.map((s: State) => s.tasks)).toEqual([1, 0, 1]);
  });

  it("are listed by day, by person and page by page", async () => {
    const { id: projectId, states } = await project();
    await task(projectId, { name: "Without a day" });
    await task(projectId, { name: "Later", dueOn: addDays(today, 9), personId: writer.memberId });
    const { id: sooner } = await task(projectId, { name: "Sooner", dueOn: addDays(today, 1) });
    await task(projectId, { name: "Finished", stateId: states.at(-1)!.id });
    expect(await names("list_project_tasks", { projectId })).toEqual([
      "Sooner",
      "Later",
      "Without a day",
      "Finished",
    ]);
    expect(await names("list_project_tasks", { projectId, done: false, person: "nobody" })).toEqual([
      "Sooner",
      "Without a day",
    ]);
    expect(await names("list_project_tasks", { projectId, done: true })).toEqual(["Finished"]);
    expect(await names("list_project_tasks", { projectId, person: writer.memberId })).toEqual(["Later"]);
    const first = await fx.ok(reading, "list_project_tasks", { projectId, limit: 3 });
    expect(await names("list_project_tasks", { projectId, limit: 3, cursor: first.nextCursor })).toEqual([
      "Finished",
    ]);

    await task(projectId, {
      name: "Waits",
      waitsFor: sooner,
      personId: writer.memberId,
      dueOn: addDays(today, 20),
    });
    const mine = await fx.ok(writer.token, "list_my_tasks");
    expect(mine).toMatchObject({ waiting: 1, items: [{ name: "Later", project: { name: "Acme" } }] });
    expect(await names("list_my_tasks", { waiting: true }, writer.token)).toEqual(["Later", "Waits"]);
  });

  it("are found by their words, and pointed at in the chat of the assistant", async () => {
    const { id: projectId } = await project({ app: "stackly" });
    const { id } = await task(projectId, { note: "For the bakery" });
    const found = await fx.ok(reading, "find_tasks", { words: "BAKERY" });
    expect(found).toMatchObject({ projects: [], tasks: [{ id, project: { id: projectId, name: "Acme" } }] });
    expect((await fx.ok(reading, "find_tasks", { words: "acm" })).projects).toMatchObject([
      { id: projectId },
    ]);
    expect(await fx.ok(limited, "find_tasks", { words: "a" })).toEqual({ projects: [], tasks: [] });
    const own = assistantCaller(assistant.session, null);
    expect(await mentionable(fx.studio, own, "home page")).toEqual([
      { kind: "task", title: "Draw the home page", path: `/tasks/projects/${projectId}?task=${id}` },
    ]);
  });

  it("stand in the calendar when a tool asks for them", async () => {
    const { id: projectId } = await project({ app: "stackly" });
    const { id } = await task(projectId, { dueOn: "2027-01-31", personId: writer.memberId });
    const range = { from: "2027-01-01", to: "2027-01-31" };
    expect((await fx.ok(reading, "list_calendar", range)).items).toEqual([]);
    const { items } = await fx.ok(reading, "list_calendar", { ...range, also: ["tasks"], app: "stackly" });
    expect(items).toEqual([
      expect.objectContaining({
        kind: "task",
        id,
        title: "Draw the home page",
        day: "2027-01-31",
        time: null,
        project: { id: projectId, name: "Acme" },
        done: false,
      }),
    ]);
    for (const [token, more] of [
      [limited, {}],
      [reading, { network: "x" }],
    ] as const)
      expect((await fx.ok(token, "list_calendar", { ...range, also: ["tasks"], ...more })).items).toEqual([]);
  });

  it("refuse a change after somebody else's, and a circle", async () => {
    const { id: projectId, revision: read } = await project();
    const one = await task(projectId, { name: "One" });
    const two = await task(projectId, { name: "Two", waitsFor: one.id });
    await fx.ok(full, "update_task", { id: one.id, revision: one.revision, name: "First" });
    for (const revision of [one.revision, "not a number"])
      expect(await refused(full, "update_task", { id: one.id, revision, note: "x" })).toMatchObject({
        status: 409,
        code: "conflict",
      });
    const { revision } = await fx.ok(reading, "get_task", { id: one.id });
    expect(await refused(full, "update_task", { id: one.id, revision, waitsFor: two.id })).toMatchObject({
      status: 409,
      code: "circle",
    });
    await fx.ok(full, "update_project", { id: projectId, revision: read, name: "Acme shop" });
    expect(await refused(full, "update_project", { id: projectId, revision: read, name: "x" })).toMatchObject(
      {
        status: 409,
        code: "conflict",
      },
    );
  });

  it("have parts and comments, and come back after deleting", async () => {
    const { id: projectId } = await project();
    const { id } = await task(projectId, { personId: writer.memberId });
    const { partIds } = await fx.ok(full, "add_task_parts", { id, parts: ["Phone", "Desktop"] });
    await fx.ok(full, "change_task_part", { id, partId: partIds[0], done: true, name: "Phones" });
    await fx.ok(full, "delete_task_part", { id, partId: partIds[1] });
    const { commentId } = await fx.ok(writer.token, "comment_on_task", { id, text: "Which colours?" });
    expect(await fx.ok(reading, "get_task", { id })).toMatchObject({
      parts: [{ id: partIds[0], name: "Phones", done: true }],
      comments: [{ id: commentId, text: "Which colours?", mine: false }],
    });
    // Only who wrote a comment deletes it.
    expect((await refused(full, "delete_task_comment", { id, commentId })).status).toBe(404);

    await fx.ok(full, "delete_task", { id });
    expect((await refused(reading, "get_task", { id })).status).toBe(404);
    expect(await names("list_deleted_tasks", { projectId })).toEqual(["Draw the home page"]);
    await fx.ok(full, "undelete_task", { projectId, id });
    expect(await fx.ok(reading, "get_task", { id })).toMatchObject({ comments: [{ id: commentId }] });
    await fx.ok(writer.token, "delete_task_comment", { id, commentId });
    expect(await fx.ok(reading, "get_task", { id })).toMatchObject({ comments: [] });
  });

  it("move with their states and leave the lists with an archived project", async () => {
    const { id: projectId, states, revision } = await project();
    const { id } = await task(projectId, { stateId: states[1]!.id, personId: writer.memberId });
    await fx.ok(full, "update_project", {
      id: projectId,
      revision,
      states: [{ id: states[0]!.id, name: "Open" }, { name: "Check" }, { id: states[2]!.id, name: "Done" }],
    });
    expect(await fx.ok(reading, "get_task", { id })).toMatchObject({ state: "Open" });
    await fx.ok(full, "archive_project", { id: projectId, archived: true });
    expect(await names("list_my_tasks", {}, writer.token)).toEqual([]);
    expect(await names("list_projects")).toEqual([]);
    expect(await names("list_projects", { archived: true })).toEqual(["Acme"]);
    await fx.ok(full, "archive_project", { id: projectId, archived: false });
    expect(await names("list_my_tasks", {}, writer.token)).toEqual(["Draw the home page"]);
  });

  it("stay away from a member of another app and from a role without them", async () => {
    const { id: projectId, revision } = await project({ app: "stackly" });
    const { id } = await task(projectId);
    expect(await names("list_projects", {}, limited)).toEqual([]);
    const { partIds } = await fx.ok(full, "add_task_parts", { id, parts: ["Phone"] });
    const calls: [string, object][] = [
      ["get_project", { id: projectId }],
      ["list_project_tasks", { projectId }],
      ["list_deleted_tasks", { projectId }],
      ["create_task", { projectId, name: "x" }],
      ["get_task", { id }],
      ["update_task", { id, revision: "1", name: "x" }],
      ["delete_task", { id }],
      ["undelete_task", { projectId, id }],
      ["add_task_parts", { id, parts: ["x"] }],
      ["change_task_part", { id, partId: partIds[0], done: true }],
      ["delete_task_part", { id, partId: partIds[0] }],
      ["comment_on_task", { id, text: "x" }],
      ["delete_task_comment", { id, commentId: id }],
    ];
    for (const [name, input] of calls) expect((await refused(limited, name, input)).status, name).toBe(404);
    // Writers work on tasks; projects are for those who manage them.
    for (const [name, input] of [
      ["create_project", { name: "x" }],
      ["update_project", { id: projectId, revision, name: "x" }],
      ["archive_project", { id: projectId, archived: true }],
    ] as const)
      expect((await refused(writer.token, name, input)).status, name).toBe(403);
    const { token: viewer } = await fx.token({ role: "viewer" });
    expect((await refused(viewer, "list_projects", {})).status).toBe(403);
    for (const name of ["create_task", "comment_on_task"])
      expect((await refused(reading, name, { projectId, id, name: "x", text: "x" })).status, name).toBe(403);
  });
});

describe("cards about projects and tasks", () => {
  const said = async (name: string, input: object) => {
    const { item, fields, link, destructive } = await assistant.card(name, input);
    return { item, link, destructive, fields: fields.map((f) => [f.label, f.before, f.after]) };
  };

  it("say what a new project and a new task would be", async () => {
    expect(await said("create_project", { name: "Acme", app: "stackly", states: "client" })).toMatchObject({
      item: null,
      fields: [
        ["Name", null, "Acme"],
        ["App", null, "Stackly"],
        ["States", null, "To do, In work, With the client, Done"],
      ],
    });
    const { id: projectId } = await project();
    expect(await names("list_projects")).toEqual(["Acme"]);
    const card = await said("create_task", {
      projectId,
      name: "Send the invoice",
      personId: writer.memberId,
      dueOn: "2027-01-31",
      repeat: { every: 2, unit: "month" },
      parts: ["Hours", "Costs"],
    });
    expect(card).toMatchObject({ item: "New in Acme", link: `/tasks/projects/${projectId}` });
    expect(card.fields).toEqual([
      ["Name", null, "Send the invoice"],
      ["State", null, "To do"],
      ["Who does it", null, expect.stringMatching(/^writer/)],
      ["Due", null, "Sunday 31 January 2027"],
      ["Comes again", null, "Every 2 months"],
      ["Parts", null, "Hours\nCosts"],
    ]);
    // Nothing of a card is there before it is applied.
    expect(await names("list_project_tasks", { projectId })).toEqual([]);
  });

  it("say what else a change brings", async () => {
    const { id: projectId, states, revision: read } = await project();
    const first = await task(projectId, { name: "Text" });
    const { id, revision } = await task(projectId, {
      stateId: states[1]!.id,
      waitsFor: first.id,
      dueOn: addDays(today, 1),
      repeat: { every: 1, unit: "day" },
      parts: ["Phone"],
    });
    const done = await said("update_task", { id, revision, done: true });
    expect(done.item).toBe('"Draw the home page" in Acme');
    expect(done.link).toBe(`/tasks/projects/${projectId}?task=${id}`);
    expect(done.fields).toEqual([
      ["State", "In work", "Done"],
      ["The next one", null, expect.stringMatching(/^Due on \w+day \d+ \w+ \d{4}$/)],
      ["Still open", null, "Text, and this one waits for it"],
    ]);
    await expect(assistant.card("update_task", { id, revision: "77", done: true })).rejects.toThrow(
      "conflict",
    );
    await expect(
      assistant.card("update_task", { id: first.id, revision: first.revision, waitsFor: id }),
    ).rejects.toThrow("circle");

    expect((await said("comment_on_task", { id, text: "Ready?" })).fields).toEqual([
      ["Comment", null, "Ready?"],
    ]);
    const { commentId } = await assistant.ok("comment_on_task", { id, text: "Ready?" });
    expect(await said("delete_task_comment", { id, commentId })).toMatchObject({
      destructive: true,
      fields: [["Comment", null, "Ready?"]],
    });
    expect((await said("add_task_parts", { id, parts: ["Desktop"] })).fields).toEqual([
      ["Parts", "Phone", "Phone\nDesktop"],
    ]);
    expect(await said("delete_task", { id })).toMatchObject({
      link: null,
      destructive: true,
      fields: [["Deleted with it", null, "1 part, 1 comment"]],
    });

    const kept = [states[0]!, states[2]!].map(({ id, name }) => ({ id, name }));
    expect((await said("update_project", { id: projectId, revision: read, states: kept })).fields).toEqual([
      ["States", "To do, In work, Done", "To do, Done"],
      ['Tasks in "In work"', null, '1, moved to "To do"'],
    ]);
    expect((await said("archive_project", { id: projectId, archived: true })).fields).toEqual([
      ["Archived", "No", "Yes"],
      ["Open tasks", null, "2, out of the lists of everybody"],
    ]);
    await assistant.ok("delete_task", { id });
    expect((await said("undelete_task", { projectId, id })).item).toBe('"Draw the home page" in Acme');
  });
});
