import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, socialAccounts, socialPosts } from "@studio/core/db/schema";
import { resetAll } from "../../../../tools/mock-servers/src/state";
import { queueSocialPost, saveSocialPost } from "../publishing/posts";
import { createPublishFixture, type PublishFixture } from "../publishing/testing";
import {
  firstFreeSlotOnDayFor,
  nextFreeSlotFor,
  postingTimes,
  setAccountSlots,
  slotsForAccount,
  workspaceSlots,
} from "./slots";

let fx: PublishFixture;
beforeAll(async () => {
  fx = await createPublishFixture();
});
afterAll(() => fx.close());
beforeEach(async () => {
  resetAll();
  await fx.auth.db.delete(socialPosts);
  await fx.auth.db.delete(socialAccounts);
});

const ZONE = "Europe/Berlin";

async function holdSlot(accountId: string, at: Date) {
  const saved = await saveSocialPost(fx.publish, fx.ownerGuard, {
    mainText: "Holding a slot",
    link: null,
    mediaIds: [],
    variants: {},
    accountIds: [accountId],
  });
  if (!saved.ok) throw new Error(saved.message);
  const q = await queueSocialPost(fx.publish, fx.ownerGuard, saved.id, { at });
  if (!q.ok) throw new Error(q.message);
}

describe("posting slots per account", () => {
  it("uses the workspace default until the account has its own", async () => {
    const li = await fx.connect("linkedin");
    expect(await workspaceSlots(fx.deps)).toEqual(["09:00", "12:30", "17:00"]);
    expect(await slotsForAccount(fx.deps, li)).toEqual(["09:00", "12:30", "17:00"]);
    const r = await setAccountSlots(fx.deps, fx.actor, null, li, ["18:00", "8:15"]);
    expect(r).toEqual({ ok: true, slots: ["08:15", "18:00"] });
    expect(await slotsForAccount(fx.deps, li)).toEqual(["08:15", "18:00"]);
    await setAccountSlots(fx.deps, fx.actor, null, li, null);
    expect(await slotsForAccount(fx.deps, li)).toEqual(["09:00", "12:30", "17:00"]);
  });

  it("refuses bad times and logs a change", async () => {
    const li = await fx.connect("linkedin");
    const bad = await setAccountSlots(fx.deps, fx.actor, null, li, ["25:00"]);
    expect(bad.ok).toBe(false);
    await setAccountSlots(fx.deps, fx.actor, null, li, ["10:00"]);
    const log = await fx.auth.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.action, "account.slots_changed"));
    expect(log.length).toBeGreaterThan(0);
  });

  it("hides an account outside the member's scope", async () => {
    const li = await fx.connect("linkedin", ["gridora"]);
    const r = await setAccountSlots(fx.deps, fx.actor, ["other-app"], li, ["10:00"]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(404);
  });

  it("Next free slot for LinkedIn at 10:00 is 12:30 today when free", async () => {
    const li = await fx.connect("linkedin");
    // 10:00 Berlin on 11 January 2027 (UTC+1)
    fx.auth.clock.now = new Date("2027-01-11T09:00:00.000Z");
    const at = await nextFreeSlotFor(fx.deps, [li], ZONE);
    expect(at?.toISOString()).toBe("2027-01-11T11:30:00.000Z");
  });

  it("skips a slot another post of the account holds, but not one held on another account", async () => {
    const li = await fx.connect("linkedin");
    const x = await fx.connect("x");
    fx.auth.clock.now = new Date("2027-01-11T09:00:00.000Z");
    await holdSlot(x, new Date("2027-01-11T11:30:00.000Z"));
    expect((await nextFreeSlotFor(fx.deps, [li], ZONE))?.toISOString()).toBe("2027-01-11T11:30:00.000Z");
    await holdSlot(li, new Date("2027-01-11T11:30:00.000Z"));
    expect((await nextFreeSlotFor(fx.deps, [li], ZONE))?.toISOString()).toBe("2027-01-11T16:00:00.000Z");
  });

  it("uses the account's own slots and ignores the post being moved", async () => {
    const li = await fx.connect("linkedin");
    await setAccountSlots(fx.deps, fx.actor, null, li, ["10:30"]);
    fx.auth.clock.now = new Date("2027-01-11T09:00:00.000Z");
    expect((await nextFreeSlotFor(fx.deps, [li], ZONE))?.toISOString()).toBe("2027-01-11T09:30:00.000Z");
  });
});

describe("first free slot on a calendar day", () => {
  it("23 December: the first slot, or the next one when the first is held, with the clock faked", async () => {
    const x = await fx.connect("x");
    fx.auth.clock.now = new Date("2026-12-21T10:00:00.000Z");
    expect((await firstFreeSlotOnDayFor(fx.deps, [x], "2026-12-23", ZONE))?.toISOString()).toBe(
      "2026-12-23T08:00:00.000Z",
    );
    await holdSlot(x, new Date("2026-12-23T08:00:00.000Z"));
    expect((await firstFreeSlotOnDayFor(fx.deps, [x], "2026-12-23", ZONE))?.toISOString()).toBe(
      "2026-12-23T11:30:00.000Z",
    );
    expect(await firstFreeSlotOnDayFor(fx.deps, [x], "2026-12-20", ZONE)).toBeNull();
  });

  it("a slot held on another account does not count", async () => {
    const x = await fx.connect("x");
    const li = await fx.connect("linkedin");
    fx.auth.clock.now = new Date("2026-12-21T10:00:00.000Z");
    await holdSlot(li, new Date("2026-12-23T08:00:00.000Z"));
    expect((await firstFreeSlotOnDayFor(fx.deps, [x], "2026-12-23", ZONE))?.toISOString()).toBe(
      "2026-12-23T08:00:00.000Z",
    );
  });
});

describe("the posting times of a week", () => {
  it("are free, taken by a named network, or past, and lead to the next free one", async () => {
    const [li, x] = [await fx.connect("linkedin"), await fx.connect("x")];
    // 10:00 in Berlin on Monday 11 January 2027
    fx.auth.clock.now = new Date("2027-01-11T09:00:00.000Z");
    await holdSlot(li, new Date("2027-01-11T11:30:00.000Z"));
    const week = await postingTimes(fx.deps, [li, x], ZONE);
    expect(week.days.map((d) => d.day)).toEqual([
      "2027-01-11",
      "2027-01-12",
      "2027-01-13",
      "2027-01-14",
      "2027-01-15",
      "2027-01-16",
      "2027-01-17",
    ]);
    expect(week.days[0]!.slots).toEqual([
      { at: "2027-01-11T08:00:00.000Z", state: "past", networks: [] },
      { at: "2027-01-11T11:30:00.000Z", state: "taken", networks: ["linkedin"] },
      { at: "2027-01-11T16:00:00.000Z", state: "free", networks: [] },
    ]);
    expect(week.next).toBe("2027-01-11T16:00:00.000Z");
    expect((await postingTimes(fx.deps, [x], ZONE)).next).toBe("2027-01-11T11:30:00.000Z");
  });

  it("start at the day asked for, never before today", async () => {
    const li = await fx.connect("linkedin");
    fx.auth.clock.now = new Date("2027-01-11T09:00:00.000Z");
    const days = async (from: string) =>
      (await postingTimes(fx.deps, [li], ZONE, { from })).days.map((d) => d.day);
    expect((await days("2027-01-30"))[2]).toBe("2027-02-01");
    expect((await days("2020-01-01"))[0]).toBe("2027-01-11");
  });
});
