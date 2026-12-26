import { describe, expect, it } from "vitest";
import { firstFreeSlotOnDay } from "./slots";

const ZONE = "Europe/Berlin";
const SLOTS = ["09:00", "12:30", "17:00"];
const now = new Date("2026-12-21T10:00:00.000Z");

describe("first free slot on a calendar day", () => {
  it("is the day's first slot when nothing holds it", () => {
    expect(
      firstFreeSlotOnDay({ now, day: "2026-12-23", slots: SLOTS, zone: ZONE, taken: [] })?.toISOString(),
    ).toBe("2026-12-23T08:00:00.000Z");
  });

  it("skips slots that are held", () => {
    const taken = [new Date("2026-12-23T08:00:00.000Z"), new Date("2026-12-23T11:30:00.000Z")];
    expect(
      firstFreeSlotOnDay({ now, day: "2026-12-23", slots: SLOTS, zone: ZONE, taken })?.toISOString(),
    ).toBe("2026-12-23T16:00:00.000Z");
  });

  it("is null when every slot is held, and for a day that has passed", () => {
    const all = SLOTS.map(
      (s) => new Date(`2026-12-23T${s === "09:00" ? "08:00" : s === "12:30" ? "11:30" : "16:00"}:00.000Z`),
    );
    expect(firstFreeSlotOnDay({ now, day: "2026-12-23", slots: SLOTS, zone: ZONE, taken: all })).toBeNull();
    expect(firstFreeSlotOnDay({ now, day: "2026-12-20", slots: SLOTS, zone: ZONE, taken: [] })).toBeNull();
  });

  it("on today, only slots still ahead count", () => {
    const at = new Date("2026-12-21T09:00:00.000Z"); // 10:00 in Berlin
    expect(
      firstFreeSlotOnDay({ now: at, day: "2026-12-21", slots: SLOTS, zone: ZONE, taken: [] })?.toISOString(),
    ).toBe("2026-12-21T11:30:00.000Z");
  });
});
