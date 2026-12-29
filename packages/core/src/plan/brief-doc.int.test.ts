import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apps, docs, ideas } from "../db/schema";
import { docToMarkdown } from "../docs/markdown";
import { createDoc, deleteDoc, getDoc, keepForMe, moveDoc } from "../docs/docs";
import type { GuardSession } from "../rbac/authorize";
import type { Permission } from "../rbac/permissions";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { briefsOf, ideaOfBrief, writeBrief } from "./brief-doc";

let fx: AuthFixture;
let ada: GuardSession;
let ben: GuardSession;
const member = (id: string, appScope: string[] | null, permissions: Permission[]): GuardSession => ({
  member: { id, email: "m@example.com", name: "M", appScope },
  role: { id: "r", key: null, name: "Role", permissions },
});
const ALL: Permission[] = ["marketing.docs", "blog.write", "social.draft"];

beforeAll(async () => {
  fx = await createAuthFixture();
  await fx.db.insert(apps).values([
    { slug: "gridora", name: "Gridora" },
    { slug: "stackly", name: "Stackly" },
  ]);
  ada = member(fx.ownerId, null, ALL);
  ben = member(await fx.addMember("ben@example.com"), ["gridora"], ALL);
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.db.delete(ideas);
  await fx.db.delete(docs);
});

const idea = async (text = "**Winter** tyres\n\nWhen to change them", appSlug: string | null = "gridora") =>
  (await fx.db.insert(ideas).values({ text, appSlug }).returning())[0]!;
const again = async (id: string) => (await fx.db.select().from(ideas).where(eq(ideas.id, id)))[0]!;
const write = async (session: GuardSession, id: string) => {
  const made = await writeBrief(fx.db, session, id);
  if (!made.ok) throw new Error(made.message);
  return made;
};

describe("the brief of an idea", () => {
  it("is a doc from the template with the words of the idea, and both lead to each other", async () => {
    const row = await idea();
    const { id, existing } = await write(ben, row.id);
    expect(existing).toBe(false);
    const doc = (await getDoc(fx.db, ada, id))!;
    expect(doc.title).toBe("Brief: Winter tyres");
    const { markdown } = docToMarkdown(doc.body, { for: "copy" });
    expect(markdown).toContain("When to change them");
    expect(markdown).toContain("## Who reads it");
    expect((await briefsOf(fx.db, ada, [await again(row.id)])).get(row.id)).toEqual({
      id,
      title: "Brief: Winter tyres",
    });
    expect(await ideaOfBrief(fx.db, ada, id)).toEqual({ id: row.id, title: "Winter tyres" });
  });

  it("is written once, also when two ask in the same moment", async () => {
    const row = await idea();
    const made = await Promise.all([write(ada, row.id), write(ben, row.id)]);
    expect(new Set(made.map((m) => m.id)).size).toBe(1);
    expect(await fx.db.select().from(docs)).toHaveLength(1);
    expect(await write(ada, row.id)).toEqual({ ok: true, id: made[0]!.id, existing: true });
  });

  it("goes beside the newest one, so a team can keep them together", async () => {
    const folder = await createDoc(fx.db, ada, { title: "Briefs" });
    if (!folder.ok) throw new Error(folder.message);
    const first = await write(ada, (await idea()).id);
    expect(await moveDoc(fx.db, ada, first.id, { parentId: folder.id })).toMatchObject({ ok: true });
    const second = await write(ben, (await idea("Summer tyres")).id);
    expect((await getDoc(fx.db, ada, second.id))!.parentId).toBe(folder.id);
  });

  it("can be written again after the doc was deleted", async () => {
    const row = await idea();
    const first = await write(ada, row.id);
    await deleteDoc(fx.db, ada, first.id);
    expect((await briefsOf(fx.db, ada, [await again(row.id)])).size).toBe(0);
    const second = await write(ada, row.id);
    expect(second.id).not.toBe(first.id);
    expect((await again(row.id)).docId).toBe(second.id);
    // Gone for good, the idea stays.
    await fx.db.delete(docs);
    expect((await again(row.id)).docId).toBeNull();
  });

  it("does not show a doc that somebody keeps for themselves", async () => {
    const row = await idea();
    const { id } = await write(ada, row.id);
    expect(await keepForMe(fx.db, ada, id, true)).toMatchObject({ ok: true });
    const now = await again(row.id);
    expect((await briefsOf(fx.db, ada, [now])).size).toBe(1);
    expect((await briefsOf(fx.db, ben, [now])).size).toBe(0);
  });

  it("does not show an idea to somebody who does not plan with it", async () => {
    const foreign = await idea("Stackly only", "stackly");
    expect(await writeBrief(fx.db, ben, foreign.id)).toMatchObject({ ok: false, status: 404 });
    const { id } = await write(ada, foreign.id);
    expect(await ideaOfBrief(fx.db, ben, id)).toBeNull();
    const noDocs = member(ada.member.id, null, ["blog.write"]);
    expect((await briefsOf(fx.db, noDocs, [await again(foreign.id)])).size).toBe(0);
  });
});
