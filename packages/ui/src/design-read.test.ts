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

describe("the Pressizo mark", () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, "../../..", path), "utf8");
  const drawing = (source: string) => [
    ...[...source.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]),
    ...[...source.matchAll(/<circle ([^>]*?)\s*\/>/g)].map((m) => m[1]),
  ];
  const favicon = read("apps/web/src/app/icon.svg");
  const component =
    /export function Logomark[\s\S]*?\n}\n/.exec(read("packages/ui/src/icons.tsx"))?.[0] ?? "";
  const css = read("packages/ui/src/tokens.css");

  it("is the same drawing in the app, the favicon and the README", () => {
    expect(drawing(favicon).length).toBeGreaterThan(1);
    expect(drawing(component)).toEqual(drawing(favicon));
    expect(read("docs/pictures/icon.svg")).toBe(favicon);
  });

  it("has the logo colour of each theme in the favicon, which cannot read the tokens", () => {
    const brand = [...css.matchAll(/--logo: (#[0-9a-f]{6});/g)].map((m) => m[1]);
    const fills = [...favicon.matchAll(/fill: (#[0-9a-f]{6});/g)].map((m) => m[1]);
    expect(brand).toHaveLength(2);
    expect(fills).toEqual(brand);
  });
});
