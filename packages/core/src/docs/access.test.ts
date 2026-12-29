import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { codeParts, readsOf, ROOT } from "../testing/reads-of";

const READS = /\b(?:from|innerJoin|leftJoin)\(docs\b|\b(?:from|join) docs\b/;
/** `rowsOf` is the condition for the rows of one table; the last test here looks at it. */
const GUARDS = /\b(?:readableDocs|deletedReadableDocs|rowsOf)\(/;

/** Reads of docs without the condition, each with the reason why it needs none. */
const WITHOUT: Record<string, string> = {
  "packages/core/src/docs/docs.ts branchOf": "only for a doc that was read with the condition before",
  "packages/core/src/docs/docs.ts tableLock":
    "only the lock of the table of a row that is read with the condition",
  "packages/core/src/docs/docs.ts place": "counts positions, answers nothing",
  "packages/core/src/docs/docs.ts shownIn": "answers the number of a doc, which only moves a table there",
  "packages/core/src/docs/table/query.ts linked": "answers whether a row has a link, and nothing about it",
  "packages/core/src/docs/table/change.ts everyValue":
    "only for a table that was read with the condition before",
  "packages/core/src/docs/table/change.ts otherEnd":
    "a deleted table counts too; one with other readers than the table that was read is left out",
  "packages/core/src/docs/left.ts privateDocCounts": "answers numbers only",
  "packages/core/src/docs/versions.ts keepQuietVersions": "the worker, answers a number only",
  "packages/core/src/media/service.ts mediaUsage": "usageFor takes out what the member may not open",
};

describe("reading docs", () => {
  const found = readsOf(READS, GUARDS);

  it("goes through one condition everywhere", () => {
    expect(found.length).toBeGreaterThan(8);
    expect(found.filter((f) => !f.guarded && !(f.place in WITHOUT)).map((f) => f.place)).toEqual([]);
  });

  it("goes through it for the rows of a table too", () => {
    const code = readFileSync(join(ROOT, "packages/core/src/docs/table/rows.ts"), "utf8");
    expect(codeParts(code).find((p) => p.name === "rowsOf")!.text).toContain("readableDocs(session)");
  });

  it("has no exception that is not needed any more", () => {
    const open = new Set(found.filter((f) => !f.guarded).map((f) => f.place));
    expect(Object.keys(WITHOUT).filter((place) => !open.has(place))).toEqual([]);
  });
});
