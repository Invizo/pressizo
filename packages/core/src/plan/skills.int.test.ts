import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, apps, ideas, writingSkills } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { createIdea, listIdeas, updateIdea } from "./ideas";
import { createSkill, deleteSkill, listSkills, updateSkill } from "./skills";

let fx: AuthFixture;
const session = (permissions: string[], scope: string[] | null = null): GuardSession => ({
  member: { id: fx.ownerId, email: "owner@example.com", name: "Owner", appScope: scope },
  role: { id: "r", key: null, name: "R", permissions },
});
const BOTH = ["social.draft", "blog.write"];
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
  await fx.db.delete(writingSkills);
});

const save = async (over: Partial<Parameters<typeof createSkill>[2]> = {}) => {
  const r = await createSkill(fx.db, session(BOTH), {
    name: "Friendly how-to",
    instructions: "Write for shop owners.",
    kind: "blog",
    ...over,
  });
  if (!r.ok) throw new Error(r.code);
  return r.id;
};

describe("writing skills", () => {
  it("saves, lists by name, changes and deletes, and logs the name but never the instructions", async () => {
    const id = await save();
    await save({ name: "Announcements", kind: "social" });
    expect((await listSkills(fx.db, session(BOTH))).map((s) => s.name)).toEqual([
      "Announcements",
      "Friendly how-to",
    ]);
    expect(await updateSkill(fx.db, session(BOTH), id, { name: "How-to", kind: "both" })).toEqual({
      ok: true,
    });
    expect((await listSkills(fx.db, session(BOTH))).find((s) => s.id === id)).toMatchObject({
      name: "How-to",
      kind: "both",
      instructions: "Write for shop owners.",
    });
    expect(await deleteSkill(fx.db, session(BOTH), id)).toEqual({ ok: true });
    // The log can only be added to, so read the rows of this skill.
    const log = await fx.db.select().from(activityLog).where(eq(activityLog.targetId, id));
    expect(log.map((l) => l.action).sort()).toEqual(["skill.created", "skill.deleted", "skill.updated"]);
    expect(JSON.stringify(log)).not.toContain("shop owners");
  });

  it("needs a name and instructions, and a name nobody else uses", async () => {
    const input = { name: " ", instructions: "x", kind: "blog" as const };
    expect(await createSkill(fx.db, session(BOTH), input)).toMatchObject({ code: "name_needed" });
    expect(await createSkill(fx.db, session(BOTH), { ...input, name: "A", instructions: " " })).toMatchObject(
      { code: "instructions_needed" },
    );
    await save();
    expect(await createSkill(fx.db, session(BOTH), { ...input, name: "friendly HOW-TO" })).toMatchObject({
      ok: false,
      status: 409,
      code: "name_taken",
    });
  });

  it("a skill of one app is only for members of that app", async () => {
    const id = await save({ appSlug: "stackly" });
    await save({ name: "For all" });
    const scoped = session(BOTH, ["gridora"]);
    expect((await listSkills(fx.db, scoped)).map((s) => s.name)).toEqual(["For all"]);
    expect(await updateSkill(fx.db, scoped, id, { name: "x" })).toMatchObject({ status: 404 });
    expect(await deleteSkill(fx.db, scoped, id)).toMatchObject({ status: 404 });
    expect(
      await createSkill(fx.db, scoped, { name: "N", instructions: "x", kind: "blog", appSlug: "stackly" }),
    ).toMatchObject({ status: 404 });
  });

  it("someone who only writes blog posts does not reach social skills", async () => {
    const id = await save({ kind: "social" });
    const writer = session(["blog.write"]);
    expect(await listSkills(fx.db, writer)).toEqual([]);
    expect(await updateSkill(fx.db, writer, id, { name: "x" })).toMatchObject({ status: 404 });
    expect(await createSkill(fx.db, writer, { name: "N", instructions: "x", kind: "social" })).toMatchObject({
      status: 403,
    });
  });

  it("an idea remembers its skill, and keeps going without it when the skill is deleted", async () => {
    const skillId = await save();
    const made = await createIdea(fx.db, session(BOTH), { text: "Idea", kind: "blog", skillId });
    if (!made.ok) throw new Error(made.code);
    expect((await listIdeas(fx.db, session(BOTH), {}))[0]!.skillId).toBe(skillId);
    await deleteSkill(fx.db, session(BOTH), skillId);
    expect((await listIdeas(fx.db, session(BOTH), {}))[0]!.skillId).toBeNull();
    expect(await updateIdea(fx.db, session(BOTH), made.id, { skillId })).toMatchObject({
      ok: false,
      code: "skill_not_found",
    });
  });
});
