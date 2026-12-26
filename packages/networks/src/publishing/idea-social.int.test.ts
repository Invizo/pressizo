import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ideas, socialAccounts, socialPosts } from "@studio/core/db/schema";
import { createIdea } from "@studio/core/plan/ideas";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { convertIdeaToSocial, scheduleIdeaSocial } from "./idea-social";
import { loadVisiblePost } from "./posts";
import { createPublishFixture, type PublishFixture } from "./testing";

let fx: PublishFixture;
beforeAll(async () => {
  fx = await createPublishFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  await fx.auth.db.delete(ideas);
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
  resetAll();
  fx.auth.clock.now = new Date("2027-01-10T10:00:00.000Z");
});

describe("idea to social post", () => {
  it("the composer draft holds the idea text and the idea links to the new post", async () => {
    const made = await createIdea(fx.auth.db, fx.ownerGuard, {
      text: "Black Friday stock tips",
      appSlug: "gridora",
      topics: ["tips"],
    });
    if (!made.ok) throw new Error(made.message);
    const r = await convertIdeaToSocial(fx.publish, fx.ownerGuard, made.id);
    expect(r).toMatchObject({ ok: true, existing: false });
    if (!r.ok) return;
    const detail = await loadVisiblePost(fx.publish, fx.ownerGuard, r.id);
    expect(detail?.post).toMatchObject({ mainText: "Black Friday stock tips", status: "draft" });
    expect(detail?.deliveries).toEqual([]);
    const [idea] = await fx.auth.db.select().from(ideas).where(eq(ideas.id, made.id));
    expect(idea!.socialPostId).toBe(r.id);
  });

  it("formatting in the idea becomes plain text, because networks show none", async () => {
    const made = await createIdea(fx.auth.db, fx.ownerGuard, {
      text: "**Two** tips:\n\n- count\n- label",
      topics: [],
    });
    if (!made.ok) throw new Error(made.code);
    const r = await convertIdeaToSocial(fx.publish, fx.ownerGuard, made.id);
    if (!r.ok) throw new Error(r.code);
    const [post] = await fx.auth.db.select().from(socialPosts).where(eq(socialPosts.id, r.id));
    expect(post?.mainText).toBe("Two tips:\n\n• count\n• label");
  });

  it("asking again opens the same post", async () => {
    const made = await createIdea(fx.auth.db, fx.ownerGuard, { text: "One idea", topics: [] });
    if (!made.ok) throw new Error(made.message);
    const a = await convertIdeaToSocial(fx.publish, fx.ownerGuard, made.id);
    const b = await convertIdeaToSocial(fx.publish, fx.ownerGuard, made.id);
    expect(a.ok && b.ok && a.id === b.id && b.existing).toBe(true);
    expect(await fx.auth.db.select().from(socialPosts)).toHaveLength(1);
  });

  it("an idea of another app answers 404", async () => {
    const made = await createIdea(fx.auth.db, fx.ownerGuard, {
      text: "Stackly idea",
      appSlug: "stackly",
      topics: [],
    });
    if (!made.ok) throw new Error(made.message);
    const scoped = fx.guardFor(fx.auth.ownerId, "owner@example.com", ["gridora"]);
    expect(await convertIdeaToSocial(fx.publish, scoped, made.id)).toMatchObject({ ok: false, status: 404 });
  });
});

describe("a drafted idea, scheduled for the time it was planned for", () => {
  const ZONE = "Europe/Berlin";
  const planned = async (plannedFor: string | null) => {
    const made = await createIdea(
      fx.auth.db,
      fx.ownerGuard,
      { text: "Stock tips", topics: [], plannedFor },
      { timeZone: ZONE, now: new Date("2027-01-01T10:00:00.000Z") },
    );
    if (!made.ok) throw new Error(made.code);
    return made.id;
  };

  it("keeps the reviewed text and accounts, and goes out at the first posting time of the planned day", async () => {
    const x = await fx.connect("x");
    const id = await planned("2027-01-14");
    const made = await convertIdeaToSocial(fx.publish, fx.ownerGuard, id, {
      draft: { text: "Count stock before the sale.", accountIds: [x] },
    });
    if (!made.ok) throw new Error(made.code);
    const r = await scheduleIdeaSocial(fx.publish, fx.ownerGuard, id, ZONE);
    expect(r).toMatchObject({ ok: true, status: "queued", at: new Date("2027-01-14T08:00:00.000Z") });
    const detail = await loadVisiblePost(fx.publish, fx.ownerGuard, made.id);
    expect(detail?.post).toMatchObject({
      mainText: "Count stock before the sale.",
      status: "queued",
      scheduledAt: new Date("2027-01-14T08:00:00.000Z"),
    });
  });

  it("two ideas on one day take two posting times", async () => {
    const x = await fx.connect("x");
    const times: string[] = [];
    for (let n = 0; n < 2; n++) {
      const id = await planned("2027-01-14");
      await convertIdeaToSocial(fx.publish, fx.ownerGuard, id, {
        draft: { text: `Tip ${n}`, accountIds: [x] },
      });
      const r = await scheduleIdeaSocial(fx.publish, fx.ownerGuard, id, ZONE);
      if (r.ok) times.push(r.at.toISOString());
    }
    expect(times).toEqual(["2027-01-14T08:00:00.000Z", "2027-01-14T11:30:00.000Z"]);
  });

  it("a Writer's post waits for approval at that time instead of being queued", async () => {
    const x = await fx.connect("x");
    const writer = await fx.memberWithRole("plan-writer@example.com", "writer");
    const id = await planned("2027-01-14");
    await convertIdeaToSocial(fx.publish, writer, id, { draft: { text: "Tip", accountIds: [x] } });
    expect(await scheduleIdeaSocial(fx.publish, writer, id, ZONE)).toMatchObject({
      ok: true,
      status: "waiting_approval",
    });
  });

  it("stays a draft and says why when the planned day is over, or no account is chosen", async () => {
    const x = await fx.connect("x");
    const past = await planned("2027-01-09");
    const made = await convertIdeaToSocial(fx.publish, fx.ownerGuard, past, {
      draft: { text: "Tip", accountIds: [x] },
    });
    if (!made.ok) throw new Error(made.code);
    expect(await scheduleIdeaSocial(fx.publish, fx.ownerGuard, past, ZONE)).toMatchObject({
      ok: false,
      code: "no_planned_time",
    });
    const [post] = await fx.auth.db.select().from(socialPosts).where(eq(socialPosts.id, made.id));
    expect(post?.status).toBe("draft");
    const none = await planned("2027-01-14");
    await convertIdeaToSocial(fx.publish, fx.ownerGuard, none, { draft: { text: "Tip", accountIds: [] } });
    expect(await scheduleIdeaSocial(fx.publish, fx.ownerGuard, none, ZONE)).toMatchObject({
      ok: false,
      code: "no_accounts",
    });
  });
});
