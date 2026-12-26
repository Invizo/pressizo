import { describe, expect, it } from "vitest";
import { planSlot } from "./plan-slot";

const base = {
  now: new Date("2027-03-10T10:00:00Z"),
  slots: ["09:00", "17:00"],
  zone: "Europe/Berlin",
  taken: [] as Date[],
};
const at = (iso: string) => new Date(iso);

describe("planSlot: the automatic time for a planned idea", () => {
  it("takes the first posting time of the planned day", () => {
    expect(planSlot({ ...base, plannedOn: "2027-03-14", plannedExact: true })).toEqual(
      at("2027-03-14T08:00:00Z"),
    );
  });

  it("skips a time another post already holds", () => {
    expect(
      planSlot({
        ...base,
        plannedOn: "2027-03-14",
        plannedExact: true,
        taken: [at("2027-03-14T08:00:00Z")],
      }),
    ).toEqual(at("2027-03-14T16:00:00Z"));
  });

  it("for a month without a day, takes the first free time of that month", () => {
    expect(planSlot({ ...base, plannedOn: "2027-05-01", plannedExact: false })).toEqual(
      at("2027-05-01T07:00:00Z"),
    );
  });

  it("for the month we are in, starts from now", () => {
    expect(planSlot({ ...base, plannedOn: "2027-03-01", plannedExact: false })).toEqual(
      at("2027-03-10T16:00:00Z"),
    );
  });

  it("without a date, takes the next free time", () => {
    expect(planSlot({ ...base, plannedOn: null, plannedExact: false })).toEqual(at("2027-03-10T16:00:00Z"));
  });

  it("never moves a post to another day or month when the plan has passed or is full", () => {
    expect(planSlot({ ...base, plannedOn: "2027-03-09", plannedExact: true })).toBeNull();
    expect(planSlot({ ...base, plannedOn: "2027-02-01", plannedExact: false })).toBeNull();
    expect(
      planSlot({
        ...base,
        plannedOn: "2027-03-14",
        plannedExact: true,
        taken: [at("2027-03-14T08:00:00Z"), at("2027-03-14T16:00:00Z")],
      }),
    ).toBeNull();
  });
});
