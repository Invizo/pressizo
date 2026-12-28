/** WCAG 2.x contrast helpers and the list of token pairs that must pass. */

export type Pair = {
  fg: string;
  bg: string;
  /** "text" needs 4.5:1, "ui" (borders, focus rings, markers) needs 3:1. */
  kind: "text" | "ui";
  min: number;
};

export type TokenMap = Record<string, string>;
export type ParsedTokens = { light: TokenMap; dark: TokenMap };

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Not a 6 digit hex colour: ${hex}`);
  const n = parseInt(m[1]!, 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

function declarations(block: string): TokenMap {
  const out: TokenMap = {};
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) out[m[1]!] = m[2]!.trim();
  return out;
}

function blockBody(css: string, opener: RegExp): string {
  const match = opener.exec(css);
  if (!match) throw new Error(`Block not found: ${opener}`);
  let depth = 0;
  for (let i = match.index + match[0].length - 1; i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}" && --depth === 0) return css.slice(match.index + match[0].length, i);
  }
  throw new Error(`Unclosed block: ${opener}`);
}

/** Reads the light values (the `@theme static` block) and the dark overrides. */
export function parseTokens(css: string): ParsedTokens {
  return {
    light: declarations(blockBody(css, /@theme\s+static\s*\{/)),
    dark: declarations(blockBody(css, /\[data-theme="dark"\]\s*\{/)),
  };
}

const text = (fg: string, bg: string): Pair => ({ fg, bg, kind: "text", min: 4.5 });
const ui = (fg: string, bg: string): Pair => ({ fg, bg, kind: "ui", min: 3 });

const READING_SURFACES = [
  "--color-bg",
  "--color-surface",
  "--color-surface-2",
  "--color-hover",
  "--color-pressed",
  "--color-nav",
  "--color-nav-on",
];
/** The line of each channel in the Home charts, which stand on a card. */
const CHART_COLOURS = ["blog", "x", "linkedin", "facebook", "instagram", "youtube", "bluesky", "threads"].map(
  (channel) => `--chart-${channel}`,
);
const APP_COLOURS = ["--app-gridora", "--app-odoosync", "--app-fraudguard", "--app-invizoai", "--app-none"];

export const PAIRS: Pair[] = [
  ...READING_SURFACES.map((bg) => text("--color-text", bg)),
  text("--color-text", "--color-neutral-bg"),
  text("--color-text", "--tint-map"),
  text("--color-text-2", "--tint-map"),
  ...READING_SURFACES.map((bg) => text("--color-text-2", bg)),
  ...["--color-bg", "--color-surface", "--color-surface-2", "--color-hover"].map((bg) =>
    text("--color-link", bg),
  ),
  ...["--color-bg", "--color-surface", "--color-surface-2", "--color-hover"].map((bg) =>
    text("--color-link-hover", bg),
  ),
  text("--color-on-primary", "--color-primary"),
  text("--color-on-primary", "--color-primary-hover"),
  text("--color-crit", "--color-crit-bg"),
  text("--color-crit", "--color-surface"),
  text("--color-ok", "--color-ok-bg"),
  text("--color-ok", "--color-surface"),
  text("--color-info", "--color-info-bg"),
  text("--color-warn", "--color-warn-bg"),
  text("#ffffff", "--color-crit-fill"),
  ui("--color-primary", "--color-nav-on"),
  ui("--color-input-border", "--color-surface"),
  ui("--color-input-border", "--color-bg"),
  ui("--color-input-border", "--color-surface-2"),
  ...READING_SURFACES.map((bg) => ui("--color-focus", bg)),
  ui("--color-primary", "--color-surface"),
  ui("--color-primary", "--color-bg"),
  ui("--color-crit-fill", "--color-surface"),
  // The connection map on Integrations: its lines, its current part and its words, on both of its backgrounds.
  ui("--color-primary", "--tint-map"),
  ui("--color-input-border", "--tint-map"),
  ui("--color-primary", "--color-crit-bg"),
  text("--color-text", "--color-crit-bg"),
  text("--color-text-2", "--color-crit-bg"),
  // The mark: in the sidebar, on a page without one, and on its tile in the connection map.
  ...["--color-nav", "--color-bg", "--color-surface"].map((bg) => ui("--logo", bg)),
  // The networks' marks on Accounts, in a row and in the block of accounts just found.
  ...["x", "linkedin", "facebook", "instagram", "youtube", "bluesky", "threads"].flatMap((network) =>
    ["--color-surface", "--color-surface-2"].map((bg) => ui(`--mark-${network}`, bg)),
  ),
  // The status word on a calendar item and in the count above the grid: the item itself has no colour unless it failed.
  ...["--color-bg", "--color-surface", "--color-surface-2", "--color-hover"].map((bg) =>
    text("--color-warn", bg),
  ),
  text("--color-crit", "--color-bg"),
  ...["--color-surface", "--color-surface-2", "--color-hover"].map((bg) => ui("--color-ok", bg)),
  // The same marks on an item that failed or is under the pointer.
  ...["x", "linkedin", "facebook", "instagram", "youtube", "bluesky", "threads"].flatMap((network) =>
    ["--color-crit-bg", "--color-hover"].map((bg) => ui(`--mark-${network}`, bg)),
  ),
  // The parts of a view switch that are not shown now, and the line around the one that is.
  text("--color-text-2", "--color-neutral-bg"),
  ui("--color-input-border", "--color-neutral-bg"),
  // A switch that is off, in a row under the pointer.
  ui("--color-input-border", "--color-hover"),
  ...APP_COLOURS.flatMap((app) => ["--color-surface", "--color-bg", "--color-nav"].map((bg) => ui(app, bg))),
  ...CHART_COLOURS.map((line) => ui(line, "--color-surface")),
];

function lookup(theme: TokenMap, name: string): string {
  if (name.startsWith("#")) return name;
  const value = theme[name];
  if (!value) throw new Error(`Token ${name} is not defined for this theme`);
  return value;
}

export function resolvePair(theme: TokenMap, pair: Pair): { fg: string; bg: string } {
  return { fg: lookup(theme, pair.fg), bg: lookup(theme, pair.bg) };
}
