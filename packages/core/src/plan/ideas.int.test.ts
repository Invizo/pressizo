import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, apps, ideas } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { cleanTopics, createIdea, deleteIdea, listIdeas, updateIdea } from "./ideas";

let fx: AuthFixture;
const zone = "Europe/Berlin";
/** Planning in these tests happens on 10 December 2026, whatever the day they run on. */
const december = { timeZone: zone, now: new Date("2026-12-10T12:00:00Z") };
const session = (scope: string[] | null): GuardSession => ({
  member: { id: fx.ownerId, email: "owner@example.com", name: "Owner", appScope: scope },
  role: { id: "r", key: "owner", name: "Owner", permissions: ["social.draft"] },
});
beforeAll(async () => {
  fx = await createAuthFixture();
  await fx.db.insert(apps).values([
    { slug: "gridora", name: "Gridora", blogEnabled: true, socialEnabled: true },
    { slug: "stackly", name: "Stackly", blogEnabled: true, socialEnabled: true },
  ]);
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.db.delete(ideas);
});

describe("topics", () => {
  it("are lower case, trimmed, unique and limited", () => {
    expect(cleanTopics([" Black Friday ", "black friday", "", "Tips"])).toEqual(["black friday", "tips"]);
    expect(cleanTopics(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(10);
    expect(cleanTopics(["x".repeat(80)])[0]).toHaveLength(40);
  });
});

describe("saving ideas", () => {
  it("saves an idea without a time or account, tagged by app and topic", async () => {
    const r = await createIdea(fx.db, session(null), {
      text: "Black Friday stock tips",
      appSlug: "gridora",
      topics: ["Black Friday", "tips"],
    });
    expect(r.ok).toBe(true);
    const list = await listIdeas(fx.db, session(null), {});
    expect(list).toEqual([
      expect.objectContaining({
        text: "Black Friday stock tips",
        appSlug: "gridora",
        topics: ["black friday", "tips"],
        postId: null,
        socialPostId: null,
      }),
    ]);
    expect(
      (await fx.db.select().from(activityLog).where(eq(activityLog.action, "idea.created"))).length,
    ).toBe(1);
  });

  it("needs some text, and an app that exists", async () => {
    expect(await createIdea(fx.db, session(null), { text: "   ", topics: [] })).toMatchObject({
      ok: false,
      code: "text_needed",
    });
    expect(await createIdea(fx.db, session(null), { text: "x", appSlug: "nope", topics: [] })).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it("an idea with no app is for everyone; a tagged one only for members of that app", async () => {
    await createIdea(fx.db, session(null), { text: "Company wide", topics: [] });
    await createIdea(fx.db, session(null), { text: "Gridora only", appSlug: "gridora", topics: [] });
    await createIdea(fx.db, session(null), { text: "Stackly only", appSlug: "stackly", topics: [] });
    const seen = (await listIdeas(fx.db, session(["gridora"]), {})).map((i) => i.text).sort();
    expect(seen).toEqual(["Company wide", "Gridora only"]);
    expect(
      await createIdea(fx.db, session(["gridora"]), { text: "x", appSlug: "stackly", topics: [] }),
    ).toMatchObject({ ok: false, status: 404 });
  });

  it("filters by app and topic, newest first", async () => {
    await createIdea(fx.db, session(null), { text: "One", appSlug: "gridora", topics: ["tips"] });
    await createIdea(fx.db, session(null), { text: "Two", appSlug: "stackly", topics: ["launch"] });
    expect((await listIdeas(fx.db, session(null), { app: "stackly" })).map((i) => i.text)).toEqual(["Two"]);
    expect((await listIdeas(fx.db, session(null), { topic: "tips" })).map((i) => i.text)).toEqual(["One"]);
    expect((await listIdeas(fx.db, session(null), {})).map((i) => i.text)).toEqual(["Two", "One"]);
  });

  it("keeps the month or day an idea is planned for, changes it and clears it", async () => {
    const save = async (text: string, plannedFor: string | null) => {
      const r = await createIdea(fx.db, session(null), { text, plannedFor }, december);
      if (!r.ok) throw new Error(r.code);
      return r.id;
    };
    const month = await save("Some time in March", "2027-03");
    await save("On a day", "2027-03-14");
    await save("No date", null);
    const seen = async () =>
      Object.fromEntries(
        (await listIdeas(fx.db, session(null), {})).map((i) => [i.text, [i.plannedOn, i.plannedExact]]),
      );
    expect(await seen()).toEqual({
      "Some time in March": ["2027-03-01", false],
      "On a day": ["2027-03-14", true],
      "No date": [null, false],
    });
    await updateIdea(fx.db, session(null), month, { text: "Some time in March" });
    expect((await seen())["Some time in March"]).toEqual(["2027-03-01", false]);
    await updateIdea(fx.db, session(null), month, { plannedFor: "2027-04-02" }, december);
    expect((await seen())["Some time in March"]).toEqual(["2027-04-02", true]);
    await updateIdea(fx.db, session(null), month, { plannedFor: null });
    expect((await seen())["Some time in March"]).toEqual([null, false]);
  });

  it("refuses a month or day that does not exist and saves nothing", async () => {
    expect(
      await createIdea(fx.db, session(null), { text: "x", plannedFor: "2027-02-30" }, december),
    ).toMatchObject({
      ok: false,
      status: 400,
      code: "planned_bad",
    });
    expect(await listIdeas(fx.db, session(null), {})).toEqual([]);
  });

  describe("in the past", () => {
    const refusal = {
      ok: false,
      status: 400,
      code: "planned_past",
      message: "That date has passed. Choose this month, a later one, or no date.",
    };
    const old = async (plannedOn: string, plannedExact: boolean) => {
      const [row] = await fx.db
        .insert(ideas)
        .values({ text: "Old idea", topics: [], plannedOn, plannedExact, createdBy: fx.ownerId })
        .returning({ id: ideas.id });
      return row!.id;
    };
    const planned = async () =>
      (await listIdeas(fx.db, session(null), {})).map((i) => [i.text, i.plannedOn, i.plannedExact]);

    it("refuses a new idea for an earlier month or day and saves nothing", async () => {
      for (const plannedFor of ["2026-11", "2025-12", "2026-12-09"])
        expect(await createIdea(fx.db, session(null), { text: "x", plannedFor }, december)).toEqual(refusal);
      expect(await planned()).toEqual([]);
    });

    it("takes this month and today", async () => {
      for (const plannedFor of ["2026-12", "2026-12-10"])
        expect(
          await createIdea(fx.db, session(null), { text: plannedFor, plannedFor }, december),
        ).toMatchObject({ ok: true });
      expect(await planned()).toHaveLength(2);
    });

    it("refuses to move an idea there and leaves it as it is", async () => {
      const id = await old("2026-12-20", true);
      for (const plannedFor of ["2026-12-09", "2026-11"])
        expect(await updateIdea(fx.db, session(null), id, { text: "Moved", plannedFor }, december)).toEqual(
          refusal,
        );
      expect(await planned()).toEqual([["Old idea", "2026-12-20", true]]);
    });

    it("changes the text of an old idea while its month or day stays", async () => {
      const month = await old("2026-03-01", false);
      expect(
        await updateIdea(fx.db, session(null), month, { text: "Better", plannedFor: "2026-03" }, december),
      ).toEqual({ ok: true });
      expect(await planned()).toEqual([["Better", "2026-03-01", false]]);
      // From "some time in March" to a day in March is a new date, and that day has passed.
      expect(await updateIdea(fx.db, session(null), month, { plannedFor: "2026-03-01" }, december)).toEqual(
        refusal,
      );
    });

    it("moves an old idea forward or takes its date away", async () => {
      const id = await old("2026-03-14", true);
      expect(await updateIdea(fx.db, session(null), id, { plannedFor: "2027-01" }, december)).toEqual({
        ok: true,
      });
      expect(await planned()).toEqual([["Old idea", "2027-01-01", false]]);
      expect(
        await updateIdea(fx.db, session(null), await old("2026-02-01", false), { plannedFor: null }),
      ).toEqual({
        ok: true,
      });
    });

    it("goes by the workspace time zone in the first hour of a month", async () => {
      // 00:30 on 1 December in Berlin, still 30 November in UTC.
      const now = new Date("2026-11-30T23:30:00Z");
      const save = (timeZone: string) =>
        createIdea(fx.db, session(null), { text: "x", plannedFor: "2026-11" }, { timeZone, now });
      expect(await save(zone)).toEqual(refusal);
      expect(await save("UTC")).toMatchObject({ ok: true });
    });
  });

  it("edits and deletes, out of scope answers 404", async () => {
    const r = await createIdea(fx.db, session(null), { text: "Old", appSlug: "stackly", topics: [] });
    if (!r.ok) throw new Error("create");
    expect(await updateIdea(fx.db, session(["gridora"]), r.id, { text: "New" })).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(await updateIdea(fx.db, session(null), r.id, { text: "New", topics: ["a"] })).toMatchObject({
      ok: true,
    });
    expect((await listIdeas(fx.db, session(null), {}))[0]).toMatchObject({ text: "New", topics: ["a"] });
    expect(await deleteIdea(fx.db, session(["gridora"]), r.id)).toMatchObject({ ok: false, status: 404 });
    expect(await deleteIdea(fx.db, session(null), r.id)).toMatchObject({ ok: true });
    expect(await listIdeas(fx.db, session(null), {})).toEqual([]);
  });
});

describe("ideas for the blog, for social posts or for both", () => {
  const as = (...permissions: string[]): GuardSession => ({
    ...session(null),
    role: { id: "r", key: null, name: "R", permissions },
  });
  const add = async (text: string, kind?: "blog" | "social" | "both") => {
    const r = await createIdea(fx.db, as("social.draft", "blog.write"), { text, kind });
    if (!r.ok) throw new Error(r.code);
    return r.id;
  };
  const texts = async (s: GuardSession, filter = {}) =>
    (await listIdeas(fx.db, s, filter)).map((i) => i.text).sort();

  it("an idea is for both unless it says otherwise, and the plan can show one kind", async () => {
    await add("Either");
    await add("Article", "blog");
    await add("Tweet", "social");
    const all = as("social.draft", "blog.write");
    expect(await texts(all)).toEqual(["Article", "Either", "Tweet"]);
    expect(await texts(all, { kind: "blog" })).toEqual(["Article", "Either"]);
    expect(await texts(all, { kind: "social" })).toEqual(["Either", "Tweet"]);
  });

  it("someone who only writes blog posts plans for the blog and never reaches social ideas", async () => {
    await add("Either");
    await add("Article", "blog");
    const tweet = await add("Tweet", "social");
    const writer = as("blog.write");
    expect(await texts(writer)).toEqual(["Article", "Either"]);
    expect(await updateIdea(fx.db, writer, tweet, { text: "x" })).toMatchObject({ status: 404 });
    expect(await deleteIdea(fx.db, writer, tweet)).toMatchObject({ status: 404 });
    expect(await createIdea(fx.db, writer, { text: "New", kind: "social" })).toMatchObject({ status: 403 });
    expect(await createIdea(fx.db, writer, { text: "New", kind: "blog" })).toMatchObject({ ok: true });
  });

  it("cannot move an idea to a kind the member may not plan", async () => {
    const either = await add("Either");
    expect(await updateIdea(fx.db, as("blog.write"), either, { kind: "social" })).toMatchObject({
      status: 403,
    });
    expect(await updateIdea(fx.db, as("blog.write"), either, { kind: "blog" })).toMatchObject({ ok: true });
  });
});

describe("Autopilot on an idea", () => {
  const read = async (id: string) => (await fx.db.select().from(ideas).where(eq(ideas.id, id)))[0]!;
  const make = async () => {
    const r = await createIdea(fx.db, session(null), { text: "Stock tips", topics: [] });
    if (!r.ok) throw new Error(r.code);
    return r.id;
  };

  it("follows the settings until somebody chooses on or off", async () => {
    const id = await make();
    expect(await read(id)).toMatchObject({ autopilot: null, updatedBy: fx.ownerId });
    await updateIdea(fx.db, session(null), id, { autopilot: false });
    expect((await read(id)).autopilot).toBe(false);
    await updateIdea(fx.db, session(null), id, { text: "Other tips" });
    expect((await read(id)).autopilot).toBe(false);
  });

  it("a change clears a failed try; a written post is only written again when asked", async () => {
    const id = await make();
    await fx.db.update(ideas).set({ autopilotState: "failed", autopilotError: "No key" });
    await updateIdea(fx.db, session(null), id, { text: "Other tips" });
    expect(await read(id)).toMatchObject({ autopilotState: null, autopilotError: null });
    await fx.db.update(ideas).set({ autopilotState: "written" });
    await updateIdea(fx.db, session(null), id, { text: "New tips" });
    expect((await read(id)).autopilotState).toBe("written");
    await updateIdea(fx.db, session(null), id, { autopilot: true });
    expect((await read(id)).autopilotState).toBeNull();
  });
});
