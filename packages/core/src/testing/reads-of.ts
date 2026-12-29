import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (/^(node_modules|dist|\.next|\.turbo|coverage)$/.test(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* sources(path);
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) yield path;
  }
}

/** The functions and constants at the start of a line, each with everything up to the next one. */
export function codeParts(code: string): { name: string; text: string }[] {
  const starts = [
    ...code.matchAll(/^(?:export )?(?:default )?(?:async )?(?:function|const|class|let) \*?(\w+)/gm),
  ];
  return starts.map((m, i) => ({ name: m[1]!, text: code.slice(m.index, starts[i + 1]?.index) }));
}

/** Every function that has a query like `reads`, and whether a condition like `guards` stands in it too. */
export const readsOf = (reads: RegExp, guards: RegExp): { place: string; guarded: boolean }[] =>
  [join(ROOT, "packages"), join(ROOT, "apps")].flatMap((top) =>
    [...sources(top)].flatMap((path) => {
      const code = readFileSync(path, "utf8");
      if (!reads.test(code)) return [];
      return codeParts(code)
        .filter((p) => reads.test(p.text))
        .map((p) => ({ place: `${relative(ROOT, path)} ${p.name}`, guarded: guards.test(p.text) }));
    }),
  );
