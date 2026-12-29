import { describe, expect, it } from "vitest";
import { readsOf } from "../testing/reads-of";

const READS = /\b(?:from|innerJoin|leftJoin)\((?:projects|tasks)\b|\b(?:from|join) (?:projects|tasks) /;

/** Reads of projects and tasks without the condition of their apps, each with the reason why it needs none. */
const WITHOUT: Record<string, string> = {
  "packages/core/src/media/service.ts mediaUsage": "usageFor takes out what the member may not open",
  "packages/core/src/work/list.ts LINE":
    "columns of queries that have it; a task waits only in its own project",
  "packages/core/src/work/projects.ts stillWaits": "a task waits only for one of its own project",
  "packages/core/src/work/tasks.ts waitRefusal": "only for a project that was read with it before",
  "packages/core/src/work/tasks.ts openName": "a task waits only for one of its own project",
  "packages/core/src/work/tasks.ts comesAgain": "only for a task that was read with it before",
  "packages/core/src/work/tasks.ts tellWaiting": "a task waits only for one of its own project",
  "packages/core/src/work/tasks.ts tasksInStates": "only for a project that was read with it before",
};

describe("reading projects and tasks", () => {
  const found = readsOf(READS, /\bmyProjects\(/);

  it("goes through one condition everywhere", () => {
    expect(found.length).toBeGreaterThan(8);
    expect(found.filter((f) => !f.guarded && !(f.place in WITHOUT)).map((f) => f.place)).toEqual([]);
  });

  it("has no exception that is not needed any more", () => {
    const open = new Set(found.filter((f) => !f.guarded).map((f) => f.place));
    expect(Object.keys(WITHOUT).filter((place) => !open.has(place))).toEqual([]);
  });
});
