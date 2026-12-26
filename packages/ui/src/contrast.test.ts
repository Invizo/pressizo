import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PAIRS, contrastRatio, parseTokens, resolvePair } from "./contrast";

const root = join(import.meta.dirname, "../../..");
const css = readFileSync(join(import.meta.dirname, "tokens.css"), "utf8");
const tokens = parseTokens(css);

describe("contrastRatio", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
  });
});

describe("tokens.css", () => {
  it("defines the same colour tokens for light and dark", () => {
    const names = (theme: "light" | "dark") =>
      Object.keys(tokens[theme])
        .filter((n) => n.startsWith("--color-") || n.startsWith("--app-"))
        .sort();
    expect(names("dark")).toEqual(names("light"));
    expect(names("light").length).toBeGreaterThan(30);
  });

  it("documents every token in docs/design-read.md", () => {
    const doc = readFileSync(join(root, "docs/design-read.md"), "utf8");
    const all = new Set(
      [...Object.keys(tokens.light), ...Object.keys(tokens.dark)].filter((n) => !n.includes("--line-height")),
    );
    const missing = [...all].filter((name) => !doc.includes(`\`${name}\``));
    expect(missing).toEqual([]);
  });
});

describe("contrast of every text and interface pair", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const pair of PAIRS) {
      const { fg, bg } = resolvePair(tokens[theme], pair);
      it(`${theme}: ${pair.fg} on ${pair.bg} (${pair.kind}, ${pair.min}:1)`, () => {
        expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(pair.min);
      });
    }
  }
});

describe("docs/contrast.md", () => {
  it("lists every pair for both themes with no failure", () => {
    const doc = readFileSync(join(root, "docs/contrast.md"), "utf8");
    const rows = doc.split("\n").filter((l) => /^\|\s*(light|dark)\s*\|/.test(l));
    expect(rows.length).toBe(PAIRS.length * 2);
    expect(doc).not.toMatch(/FAIL/);
    for (const theme of ["light", "dark"] as const) {
      for (const pair of PAIRS) {
        const { fg, bg } = resolvePair(tokens[theme], pair);
        const ratio = contrastRatio(fg, bg).toFixed(2);
        const found = rows.some(
          (r) =>
            new RegExp(`^\\|\\s*${theme}\\s*\\|`).test(r) &&
            r.includes(`\`${pair.fg}\``) &&
            r.includes(`\`${pair.bg}\``) &&
            r.includes(ratio),
        );
        expect(found, `${theme} ${pair.fg} on ${pair.bg} ${ratio}`).toBe(true);
      }
    }
  });
});
