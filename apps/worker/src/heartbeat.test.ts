import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { beat, isAlive } from "./heartbeat";

describe("worker heartbeat", () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "hb-")), "beat");

  it("is not alive before the first beat", () => {
    expect(isAlive(file)).toBe(false);
  });

  it("is alive right after a beat and stale after the max age", () => {
    beat(file, 1_000);
    expect(isAlive(file, 30_000, 60_000)).toBe(true);
    expect(isAlive(file, 62_000, 60_000)).toBe(false);
  });
});
