import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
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

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (/^(node_modules|dist|\.next|\.turbo|coverage)$/.test(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* sources(path);
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) yield path;
  }
}

/** The functions and constants at the start of a line, each with everything up to the next one. */
function parts(code: string): { name: string; text: string }[] {
  const starts = [
    ...code.matchAll(/^(?:export )?(?:default )?(?:async )?(?:function|const|class|let) \*?(\w+)/gm),
  ];
  return starts.map((m, i) => ({ name: m[1]!, text: code.slice(m.index, starts[i + 1]?.index) }));
}

describe("reading docs", () => {
  const found = [join(ROOT, "packages"), join(ROOT, "apps")].flatMap((top) =>
    [...sources(top)].flatMap((path) => {
      const code = readFileSync(path, "utf8");
      if (!READS.test(code)) return [];
      return parts(code)
        .filter((p) => READS.test(p.text))
        .map((p) => ({ place: `${relative(ROOT, path)} ${p.name}`, guarded: GUARDS.test(p.text) }));
    }),
  );

  it("goes through one condition everywhere", () => {
    expect(found.length).toBeGreaterThan(8);
    expect(found.filter((f) => !f.guarded && !(f.place in WITHOUT)).map((f) => f.place)).toEqual([]);
  });

  it("goes through it for the rows of a table too", () => {
    const code = readFileSync(join(ROOT, "packages/core/src/docs/table/rows.ts"), "utf8");
    expect(parts(code).find((p) => p.name === "rowsOf")!.text).toContain("readableDocs(session)");
  });

  it("has no exception that is not needed any more", () => {
    const open = new Set(found.filter((f) => !f.guarded).map((f) => f.place));
    expect(Object.keys(WITHOUT).filter((place) => !open.has(place))).toEqual([]);
  });
});
