import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const file = join(import.meta.dirname, "../../../docs/design-read.md");
const text = existsSync(file) ? readFileSync(file, "utf8") : "";

describe("docs/design-read.md", () => {
  it("exists", () => {
    expect(existsSync(file)).toBe(true);
  });

  it("states the Design Read line with the three dials", () => {
    expect(text).toMatch(
      /Reading this as: .+ for .+, in a .+ style, dial ENERGY [123] \/ RHYTHM [123] \/ MOTION [123]\./,
    );
  });

  it("covers tokens, type, spacing, radius, elevation, app markers, icons and the logo", () => {
    for (const heading of [
      "## Colour tokens",
      "## Type",
      "## Spacing",
      "## Radius",
      "## Elevation",
      "## App marker colours",
      "## Icons",
      "## Logo",
    ]) {
      expect(text, heading).toContain(heading);
    }
  });

  it("gives every token row a one-line purpose", () => {
    const rows = text.split("\n").filter((line) => /^\| `/.test(line));
    expect(rows.length).toBeGreaterThan(30);
    for (const row of rows) {
      const cells = row.split("|").map((c) => c.trim());
      const purpose = cells[cells.length - 2] ?? "";
      expect(purpose.length, row).toBeGreaterThan(8);
    }
  });

  it("records a written reason for the icon decision", () => {
    expect(text).toMatch(/R-04/);
    expect(text).toMatch(/Lucide/);
  });
});
