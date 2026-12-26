import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const script = join(import.meta.dirname, "text-check.mjs");

function run(dir: string) {
  try {
    execFileSync(process.execPath, [script, dir], { stdio: "pipe" });
    return 0;
  } catch (e) {
    return (e as { status: number }).status;
  }
}

describe("text check", () => {
  it("fails on a planted em dash and passes after removing it", () => {
    const dir = mkdtempSync(join(tmpdir(), "textcheck-"));
    mkdirSync(join(dir, "src"));
    const file = join(dir, "src", "copy.ts");
    writeFileSync(file, `export const t = "Saved ${"\u2014"} done";\n`);
    expect(run(dir)).toBe(1);
    writeFileSync(file, `export const t = "Saved. Done";\n`);
    expect(run(dir)).toBe(0);
    rmSync(dir, { recursive: true });
  });
});
