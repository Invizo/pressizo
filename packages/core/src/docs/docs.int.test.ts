import { and, eq, gt, max } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, docs } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { cleanUpDocs } from "./cleanup";
import {
  createDoc,
  deleteDoc,
  getDoc,
  keepForMe,
  listDeletedDocs,
  listDocs,
  lockDoc,
  moveDoc,
  pinDoc,
  renameDoc,
  restoreDoc,
  searchDocs,
} from "./docs";
import { privateDocCounts } from "./left";
import type { DocJson } from "./schema";

let fx: AuthFixture;
let ada: GuardSession;
let ben: GuardSession;

const member = (id: string, name: string, more: string[] = []): GuardSession => ({
  member: { id, email: `${name.toLowerCase()}@example.com`, name, appScope: null },
  role: { id: "r", key: null, name: "Writer", permissions: ["marketing.docs", ...more] },
});
const lines = (...texts: string[]): DocJson => ({
  type: "doc",
  content: texts.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
});
/** Makes a doc that has to work, and gives its number. */
async function make(session: GuardSession, input: Parameters<typeof createDoc>[2]): Promise<string> {
  const made = await createDoc(fx.db, session, input);
  if (!made.ok) throw new Error(made.message);
  return made.id;
}
const titles = async (session: GuardSession, parentId: string | null = null) =>
  (await listDocs(fx.db, session)).filter((d) => d.parentId === parentId).map((d) => d.title);

beforeAll(async () => {
  fx = await createAuthFixture();
  ada = member(fx.ownerId, "Ada", ["marketing.manage"]);
  ben = member(await fx.addMember("ben@example.com"), "Ben");
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.db.delete(docs);
});

describe("docs inside docs", () => {
  it("puts a new doc inside another, and its page leads back", async () => {
    const campaigns = await make(ada, { title: "Campaigns" });
    const inside = await make(ada, { parentId: campaigns });
    const doc = await getDoc(fx.db, ada, inside);
    expect(doc).toMatchObject({ title: "", parentId: campaigns, version: 0 });
    expect(doc?.path).toEqual([{ id: campaigns, title: "Campaigns" }]);
    expect(await titles(ada, campaigns)).toEqual([""]);
  });

  it("moves a doc with everything inside, to a place among the others", async () => {
    const a = await make(ada, { title: "A" });
    const b = await make(ada, { title: "B" });
    const c = await make(ada, { title: "C" });
    await make(ada, { title: "C1", parentId: c });
    expect(await moveDoc(fx.db, ada, c, { parentId: null, before: a })).toMatchObject({ ok: true });
    expect(await titles(ada)).toEqual(["C", "A", "B"]);
    expect(await moveDoc(fx.db, ada, c, { parentId: b })).toMatchObject({ ok: true });
    expect(await titles(ada)).toEqual(["A", "B"]);
    expect(await titles(ada, b)).toEqual(["C"]);
    expect(await titles(ada, c)).toEqual(["C1"]);
  });

  it("refuses to move a doc into itself or into a doc inside it", async () => {
    const a = await make(ada, { title: "A" });
    const a1 = await make(ada, { title: "A1", parentId: a });
    for (const parentId of [a, a1])
      expect(await moveDoc(fx.db, ada, a, { parentId })).toMatchObject({ ok: false, code: "into_itself" });
  });

  it("answers not found for a place that is gone, and for a number that is none", async () => {
    const a = await make(ada, { title: "A" });
    expect(await createDoc(fx.db, ada, { parentId: fx.ownerId })).toMatchObject({ ok: false, status: 404 });
    expect(await moveDoc(fx.db, ada, a, { parentId: fx.ownerId })).toMatchObject({ ok: false, status: 404 });
    expect(await getDoc(fx.db, ada, "not-a-number")).toBeNull();
  });

  it("finds a word that stands only in the text, and shows the place", async () => {
    await make(ada, {
      title: "Plan",
      body: lines("First things", "Then we count every shelf in the store twice"),
    });
    await make(ada, { title: "Shelf labels" });
    const found = await searchDocs(fx.db, ada, "shelf");
    expect(found.map((f) => f.title)).toEqual(["Shelf labels", "Plan"]);
    expect(found[1]!.excerpt).toContain("count every shelf in the store");
    expect(await searchDocs(fx.db, ada, "100%")).toEqual([]);
    expect(await searchDocs(fx.db, ada, " ")).toEqual([]);
  });

  it("pins a doc for one member alone", async () => {
    const a = await make(ada, { title: "A" });
    await pinDoc(fx.db, ada, a, true);
    await pinDoc(fx.db, ada, a, true);
    const pinned = async (s: GuardSession) => (await listDocs(fx.db, s)).filter((d) => d.pinned).length;
    expect([await pinned(ada), await pinned(ben)]).toEqual([1, 0]);
    await pinDoc(fx.db, ada, a, false);
    expect(await pinned(ada)).toBe(0);
  });

  it("refuses a text the schema does not know, and cuts a title that is too long", async () => {
    expect(
      await createDoc(fx.db, ada, { body: { type: "doc", content: [{ type: "iframe" }] } }),
    ).toMatchObject({
      ok: false,
      status: 400,
    });
    const id = await make(ada, { title: ` ${"x".repeat(300)} ` });
    expect((await getDoc(fx.db, ada, id))?.title).toHaveLength(200);
    expect(await renameDoc(fx.db, ada, id, "  New\nname ")).toMatchObject({ ok: true });
    expect((await getDoc(fx.db, ada, id))?.title).toBe("New name");
  });
});

describe("a doc only for one member", () => {
  it("is found by nobody else, also not by the Owner", async () => {
    const mine = await make(ben, { title: "Salary talk", body: lines("secret word"), privateToMe: true });
    const inside = await make(ben, { title: "Numbers", parentId: mine });
    expect((await getDoc(fx.db, ben, inside))?.privateToMe).toBe(true);
    for (const id of [mine, inside]) expect(await getDoc(fx.db, ada, id)).toBeNull();
    expect(await listDocs(fx.db, ada)).toEqual([]);
    expect(await searchDocs(fx.db, ada, "secret")).toEqual([]);
    for (const result of [
      await renameDoc(fx.db, ada, mine, "x"),
      await moveDoc(fx.db, ada, mine, { parentId: null }),
      await deleteDoc(fx.db, ada, mine),
      await lockDoc(fx.db, ada, mine, true),
      await pinDoc(fx.db, ada, mine, true),
      await createDoc(fx.db, ada, { parentId: mine }),
    ])
      expect(result).toMatchObject({ ok: false, status: 404 });
  });

  it("leaves no title in Activity", async () => {
    const [last] = await fx.db.select({ id: max(activityLog.id) }).from(activityLog);
    const mine = await make(ben, { title: "Salary talk", privateToMe: true });
    await deleteDoc(fx.db, ben, mine);
    await restoreDoc(fx.db, ben, mine);
    const rows = await fx.db
      .select()
      .from(activityLog)
      .where(gt(activityLog.id, last?.id ?? 0));
    expect(rows.map((r) => r.action)).toEqual(["doc.created", "doc.deleted", "doc.restored"]);
    expect(JSON.stringify(rows)).not.toContain("Salary");
    expect(JSON.stringify(rows)).not.toContain(mine);
    expect(rows.every((r) => r.targetLabel === "A private doc")).toBe(true);
  });

  it("asks before it goes into a doc of the team", async () => {
    const team = await make(ada, { title: "Team" });
    const mine = await make(ben, { title: "Mine", privateToMe: true });
    const inside = await make(ben, { title: "Inside", parentId: mine });
    expect(await moveDoc(fx.db, ben, mine, { parentId: team })).toMatchObject({
      ok: false,
      status: 409,
      code: "will_be_shared",
    });
    expect(await getDoc(fx.db, ada, inside)).toBeNull();
    expect(await moveDoc(fx.db, ben, mine, { parentId: team, share: true })).toMatchObject({ ok: true });
    expect((await getDoc(fx.db, ada, inside))?.path.map((p) => p.title)).toEqual(["Team", "Mine"]);
  });

  it("can be made from a doc nobody else wrote in, and leaves the doc it was in", async () => {
    const team = await make(ada, { title: "Team" });
    const own = await make(ben, { title: "Own", parentId: team });
    expect(await keepForMe(fx.db, ben, own, true)).toMatchObject({ ok: true });
    expect(await getDoc(fx.db, ben, own)).toMatchObject({ parentId: null, privateToMe: true });
    expect(await getDoc(fx.db, ada, own)).toBeNull();
    expect(await keepForMe(fx.db, ben, own, false)).toMatchObject({ ok: true });
    expect(await getDoc(fx.db, ada, own)).toMatchObject({ privateToMe: false });
  });

  it("never takes the work of others away", async () => {
    const team = await make(ben, { title: "Team" });
    const others = await make(ada, { title: "Of Ada", parentId: team });
    const mine = await make(ben, { title: "Mine", privateToMe: true });
    expect(await keepForMe(fx.db, ben, team, true)).toMatchObject({ ok: false, code: "others_wrote" });
    expect(await moveDoc(fx.db, ben, others, { parentId: mine })).toMatchObject({
      ok: false,
      code: "others_wrote",
    });
    expect(await getDoc(fx.db, ada, others)).not.toBeNull();
  });

  it("goes 30 days after its member was removed, unless they come back", async () => {
    const mine = await make(ben, { title: "Mine", privateToMe: true });
    await make(ben, { title: "For all" });
    expect([...(await privateDocCounts(fx.db, [ada.member.id, ben.member.id]))]).toEqual([
      [ben.member.id, 1],
    ]);
    const left = new Date("2027-01-01T00:00:00Z");
    const later = (days: number) => new Date(left.getTime() + days * 86_400_000);
    await fx.db.update(docs).set({ ownerLeftAt: left }).where(eq(docs.id, mine));
    await cleanUpDocs(fx.db, later(29));
    expect(await fx.db.select().from(docs)).toHaveLength(2);
    await cleanUpDocs(fx.db, later(31));
    expect((await fx.db.select().from(docs)).map((d) => d.title)).toEqual(["For all"]);
  });
});

describe("a locked doc", () => {
  it("can be read, and changed by nobody", async () => {
    const top = await make(ada, { title: "Brand" });
    const doc = await make(ada, { title: "Voice", parentId: top });
    expect(await lockDoc(fx.db, ada, doc, true)).toMatchObject({ ok: true });
    expect((await getDoc(fx.db, ben, doc))?.lockedBy).toBe("owner@example.com");
    for (const session of [ada, ben]) {
      for (const result of [
        await renameDoc(fx.db, session, doc, "x"),
        await moveDoc(fx.db, session, doc, { parentId: null }),
        await deleteDoc(fx.db, session, doc),
        // Not by deleting what it is in, either.
        await deleteDoc(fx.db, session, top),
      ])
        expect(result).toMatchObject({ ok: false, status: 409, code: "locked" });
    }
    expect(await lockDoc(fx.db, ada, doc, false)).toMatchObject({ ok: true });
    expect(await renameDoc(fx.db, ben, doc, "Tone")).toMatchObject({ ok: true });
  });

  it("stays with the team when the doc around it goes out of sight", async () => {
    const top = await make(ben, { title: "Brand" });
    const doc = await make(ben, { title: "Voice", parentId: top });
    const mine = await make(ben, { title: "Mine", privateToMe: true });
    await lockDoc(fx.db, ada, doc, true);
    for (const result of [
      await keepForMe(fx.db, ben, top, true),
      await moveDoc(fx.db, ben, top, { parentId: mine }),
    ])
      expect(result).toMatchObject({
        ok: false,
        code: "locked",
        message: expect.stringContaining('"Voice"'),
      });
    expect(await getDoc(fx.db, ada, doc)).not.toBeNull();
    // Moving it with the docs around it changes nothing in it.
    const other = await make(ada, { title: "Other" });
    expect(await moveDoc(fx.db, ben, top, { parentId: other })).toMatchObject({ ok: true });
  });
});

describe("deleted docs", () => {
  it("come back with everything inside", async () => {
    const a = await make(ada, { title: "A" });
    const a1 = await make(ada, { title: "A1", parentId: a });
    const alone = await make(ada, { title: "A2", parentId: a });
    await deleteDoc(fx.db, ada, alone);
    expect(await deleteDoc(fx.db, ada, a)).toMatchObject({ ok: true, inside: 1 });
    expect(await getDoc(fx.db, ada, a1)).toBeNull();
    expect((await listDeletedDocs(fx.db, ben)).map((d) => [d.title, d.inside])).toEqual([
      ["A", 1],
      ["A2", 0],
    ]);
    expect(await restoreDoc(fx.db, ben, a)).toMatchObject({ ok: true, atTop: false });
    expect(await titles(ada, a)).toEqual(["A1"]);
  });

  it("stand at the top when their place is gone", async () => {
    const a = await make(ada, { title: "A" });
    const a1 = await make(ada, { title: "A1", parentId: a });
    await deleteDoc(fx.db, ada, a1);
    await deleteDoc(fx.db, ada, a);
    expect(await restoreDoc(fx.db, ada, a1)).toMatchObject({ ok: true, atTop: true });
    expect(await titles(ada)).toEqual(["A1"]);
  });

  it("do not show the private ones of others", async () => {
    const mine = await make(ben, { title: "Mine", privateToMe: true });
    await deleteDoc(fx.db, ben, mine);
    expect(await listDeletedDocs(fx.db, ada)).toEqual([]);
    expect(await restoreDoc(fx.db, ada, mine)).toMatchObject({ ok: false, status: 404 });
  });

  it("are gone after 30 days", async () => {
    const a = await make(ada, { title: "A" });
    await make(ada, { title: "A1", parentId: a });
    await deleteDoc(fx.db, ada, a, { now: new Date("2027-01-01T00:00:00Z") });
    await cleanUpDocs(fx.db, new Date("2027-01-30T00:00:00Z"));
    expect(await fx.db.select().from(docs)).toHaveLength(2);
    await cleanUpDocs(fx.db, new Date("2027-02-01T00:00:00Z"));
    expect(await fx.db.select().from(docs)).toHaveLength(0);
  });
});

it("writes down what happened to docs of the team", async () => {
  const a = await make(ada, { title: "Launch plan" });
  await lockDoc(fx.db, ada, a, true);
  const rows = await fx.db
    .select({ action: activityLog.action, label: activityLog.targetLabel })
    .from(activityLog)
    .where(and(eq(activityLog.targetType, "doc"), eq(activityLog.targetId, a)));
  expect(rows).toEqual([
    { action: "doc.created", label: "Launch plan" },
    { action: "doc.locked", label: "Launch plan" },
  ]);
});
