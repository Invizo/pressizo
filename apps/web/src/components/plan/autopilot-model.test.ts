import { describe, expect, it } from "vitest";
import { autopilotNote } from "./autopilot-model";

const idea = {
  kind: "social",
  plannedOn: "2027-01-20",
  plannedExact: true,
  socialPostId: null,
  autopilot: null,
  autopilotState: null,
  autopilotError: null,
};
const rule = { enabled: true, allIdeas: true, leadDays: 2, direct: false };
const today = "2027-01-12";

describe("what an idea says about Autopilot", () => {
  it("nothing where Autopilot has no part", () => {
    expect(autopilotNote(idea, undefined, today)).toBeNull();
    expect(autopilotNote(idea, { ...rule, enabled: false }, today)).toBeNull();
    expect(autopilotNote({ ...idea, kind: "blog" }, rule, today)).toBeNull();
    expect(autopilotNote({ ...idea, socialPostId: "p" }, rule, today)).toBeNull();
  });

  it("the day it writes, and that the post waits for approval", () => {
    expect(autopilotNote(idea, rule, today)).toMatchObject({
      text: "Autopilot writes the post on Mon 18 January 2027. It then waits for approval.",
      mayLeaveOut: true,
    });
    expect(autopilotNote(idea, { ...rule, direct: true }, today)?.text).not.toContain("approval");
    expect(autopilotNote({ ...idea, plannedOn: "2027-01-13" }, rule, today)?.text).toContain("few minutes");
    expect(
      autopilotNote({ ...idea, plannedOn: "2027-01-01", plannedExact: false }, rule, today)?.text,
    ).toContain("few minutes");
  });

  it("why it does not write yet", () => {
    expect(autopilotNote({ ...idea, plannedOn: null }, rule, today)?.text).toContain("month or a day");
    expect(autopilotNote({ ...idea, plannedOn: "2027-01-11" }, rule, today)?.text).toContain("has passed");
  });

  it("the value each button saves", () => {
    expect(autopilotNote({ ...idea, autopilot: false }, rule, today)?.action?.value).toBeNull();
    expect(autopilotNote(idea, { ...rule, allIdeas: false }, today)?.action?.value).toBe(true);
    expect(
      autopilotNote(
        { ...idea, autopilot: true, autopilotState: "failed", autopilotError: "No key." },
        rule,
        today,
      ),
    ).toMatchObject({ tone: "failed", action: { value: true }, text: "Autopilot wrote no post. No key." });
  });
});
