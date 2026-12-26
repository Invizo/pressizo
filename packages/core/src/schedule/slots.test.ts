import { describe, expect, it } from "vitest";
import { DEFAULT_SLOTS, nextFreeSlot, normalizeSlots, slotMoment, slotsOnDay } from "./slots";

const BERLIN = "Europe/Berlin";
const iso = (d: Date | null) => d?.toISOString() ?? null;

describe("normalizeSlots", () => {
  it("keeps valid HH:MM times, sorted and without duplicates", () => {
    expect(normalizeSlots(["17:00", "9:00", "09:00", "12:30"])).toEqual({
      ok: true,
      slots: ["09:00", "12:30", "17:00"],
    });
  });
  it("refuses anything that is not a time of day", () => {
    for (const bad of ["25:00", "12:60", "noon", "", "12:30:10"]) {
      const r = normalizeSlots(["09:00", bad]);
      expect(r.ok).toBe(false);
    }
  });
  it("refuses an empty list and more than 12 slots", () => {
    expect(normalizeSlots([]).ok).toBe(false);
    const many = Array.from({ length: 13 }, (_, i) => `${String(i + 6).padStart(2, "0")}:00`);
    expect(normalizeSlots(many).ok).toBe(false);
  });
  it("defaults to 09:00, 12:30 and 17:00", () => {
    expect(DEFAULT_SLOTS).toEqual(["09:00", "12:30", "17:00"]);
  });
});

describe("slotMoment across daylight saving", () => {
  it("is 09:00 local on the day clocks go forward (Berlin, 28 March 2027)", () => {
    // CET (UTC+1) the day before, CEST (UTC+2) on the change day.
    expect(iso(slotMoment("2027-03-27", "09:00", BERLIN))).toBe("2027-03-27T08:00:00.000Z");
    expect(iso(slotMoment("2027-03-28", "09:00", BERLIN))).toBe("2027-03-28T07:00:00.000Z");
  });
  it("is 09:00 local on the day clocks go back (Berlin, 31 October 2027)", () => {
    expect(iso(slotMoment("2027-10-30", "09:00", BERLIN))).toBe("2027-10-30T07:00:00.000Z");
    expect(iso(slotMoment("2027-10-31", "09:00", BERLIN))).toBe("2027-10-31T08:00:00.000Z");
  });
  it("moves a slot inside the skipped hour to the first minute after it keeps its minutes", () => {
    // 02:30 does not exist on 28 March 2027 in Berlin; 03:30 CEST does.
    expect(iso(slotMoment("2027-03-28", "02:30", BERLIN))).toBe("2027-03-28T01:30:00.000Z");
  });
  it("uses the first of the two 02:30 on the day clocks go back", () => {
    expect(iso(slotMoment("2027-10-31", "02:30", BERLIN))).toBe("2027-10-31T00:30:00.000Z");
  });
  it("gives the same moments whatever zone the server process runs in (Docker runs in UTC)", () => {
    const before = process.env.TZ;
    try {
      for (const host of ["UTC", "America/New_York", "Asia/Dhaka", "Pacific/Auckland"]) {
        process.env.TZ = host;
        expect(iso(slotMoment("2027-10-31", "02:30", BERLIN)), host).toBe("2027-10-31T00:30:00.000Z");
        expect(iso(slotMoment("2027-03-28", "02:30", BERLIN)), host).toBe("2027-03-28T01:30:00.000Z");
        expect(iso(slotMoment("2027-10-31", "09:00", BERLIN)), host).toBe("2027-10-31T08:00:00.000Z");
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
  it("works in a zone on the other side of the world with a different change day", () => {
    // New York changes on 14 March 2027: 09:00 EDT is 13:00Z, the day before 09:00 EST is 14:00Z.
    expect(iso(slotMoment("2027-03-13", "09:00", "America/New_York"))).toBe("2027-03-13T14:00:00.000Z");
    expect(iso(slotMoment("2027-03-14", "09:00", "America/New_York"))).toBe("2027-03-14T13:00:00.000Z");
  });
  it("lists a day's slots in order", () => {
    expect(slotsOnDay("2027-03-28", ["17:00", "09:00"], BERLIN).map(iso)).toEqual([
      "2027-03-28T07:00:00.000Z",
      "2027-03-28T15:00:00.000Z",
    ]);
  });
});

describe("nextFreeSlot", () => {
  const slots = ["09:00", "12:30", "17:00"];
  it("picks 12:30 today at 10:00 when it is free", () => {
    const now = new Date("2027-01-11T09:00:00.000Z"); // 10:00 Berlin
    expect(iso(nextFreeSlot({ now, slots, zone: BERLIN, taken: [] }))).toBe("2027-01-11T11:30:00.000Z");
  });
  it("skips a slot another post already holds", () => {
    const now = new Date("2027-01-11T09:00:00.000Z");
    const taken = [new Date("2027-01-11T11:30:00.000Z")];
    expect(iso(nextFreeSlot({ now, slots, zone: BERLIN, taken }))).toBe("2027-01-11T16:00:00.000Z");
  });
  it("rolls to the next morning when today's slots are used up", () => {
    const now = new Date("2027-01-11T16:30:00.000Z"); // 17:30 Berlin
    expect(iso(nextFreeSlot({ now, slots, zone: BERLIN, taken: [] }))).toBe("2027-01-12T08:00:00.000Z");
  });
  it("does not offer the slot that is exactly now", () => {
    const now = new Date("2027-01-11T11:30:00.000Z"); // 12:30 Berlin
    expect(iso(nextFreeSlot({ now, slots, zone: BERLIN, taken: [] }))).toBe("2027-01-11T16:00:00.000Z");
  });
  it("counts the day by the workspace zone, not UTC", () => {
    // 23:30 UTC on 10 Jan is 00:30 on 11 Jan in Berlin: the 09:00 slot of the 11th is next.
    const now = new Date("2027-01-10T23:30:00.000Z");
    expect(iso(nextFreeSlot({ now, slots, zone: BERLIN, taken: [] }))).toBe("2027-01-11T08:00:00.000Z");
  });
  it("walks across the clock change without losing local time", () => {
    // Saturday 27 March 2027, 18:00 Berlin: next is 09:00 on the 28th, which is CEST.
    const now = new Date("2027-03-27T17:00:00.000Z");
    expect(iso(nextFreeSlot({ now, slots, zone: BERLIN, taken: [] }))).toBe("2027-03-28T07:00:00.000Z");
  });
  it("starts from a given earliest moment when asked (the calendar's chosen day)", () => {
    const now = new Date("2027-01-11T09:00:00.000Z");
    const from = new Date("2027-01-15T00:00:00.000Z");
    expect(iso(nextFreeSlot({ now, from, slots, zone: BERLIN, taken: [] }))).toBe("2027-01-15T08:00:00.000Z");
  });
  it("returns null when the horizon is full", () => {
    const now = new Date("2027-01-11T09:00:00.000Z");
    const taken: Date[] = [];
    for (let day = 11; day <= 12; day++)
      for (const s of slotsOnDay(`2027-01-${day}`, slots, BERLIN)) taken.push(s);
    expect(nextFreeSlot({ now, slots, zone: BERLIN, taken, horizonDays: 2 })).toBeNull();
  });
});
