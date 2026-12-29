import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * Finds every route handler (app/**\/route.ts) and every server action ("use server" file)
 * and reports the ones that do not call the permission guard. Used by route-manifest.test.ts.
 */

const GUARD_CALL = /\b(guardRequest|guardAction|guardTool|authorize)\s*\(/;
const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

export type Entry = { file: string; kind: "route" | "action"; name: string; guarded: boolean };

/** Removes comments so a commented-out guard call does not count. */
export function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
}

type Found = { name: string; start: number };

function exportsOf(source: string, onlyNames?: readonly string[]): Found[] {
  const found: Found[] = [];
  const patterns = [
    /export\s+(?:default\s+)?(?:async\s+)?function\s*\*?\s*(\w+)/g,
    /export\s+const\s+(\w+)\s*=/g,
    /export\s+default\s+(?:async\s+)?(?:function|\()/g,
  ];
  for (const pattern of patterns) {
    for (const m of source.matchAll(pattern)) {
      found.push({ name: m[1] ?? "default", start: m.index! });
    }
  }
  const reexport = source.matchAll(/export\s*\{([^}]*)\}/g);
  for (const m of reexport) {
    for (const part of m[1]!.split(",")) {
      const name = part
        .split(/\s+as\s+/)
        .at(-1)!
        .trim();
      if (name) found.push({ name, start: m.index! });
    }
  }
  const filtered = onlyNames ? found.filter((f) => onlyNames.includes(f.name)) : found;
  return filtered.sort((a, b) => a.start - b.start);
}

/** Each export's text runs to the next export; a guard call must appear inside it. */
function bodies(source: string, all: Found[], wanted: Found[]): { name: string; guarded: boolean }[] {
  const starts = all.map((f) => f.start);
  return wanted.map((f) => {
    const next = starts.find((s) => s > f.start) ?? source.length;
    return { name: f.name, guarded: GUARD_CALL.test(source.slice(f.start, next)) };
  });
}

export function checkRouteSource(file: string, raw: string): Entry[] {
  const source = stripComments(raw);
  const all = exportsOf(source);
  const methods = all.filter((f) => HTTP_METHODS.includes(f.name));
  if (methods.length === 0) return [{ file, kind: "route", name: "(no handler found)", guarded: false }];
  return bodies(source, all, methods).map((b) => ({ file, kind: "route", ...b }));
}

export function isActionFile(raw: string): boolean {
  return /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/.*\n\s*)*["']use server["']/.test(raw);
}

export function hasInlineUseServer(raw: string): boolean {
  return !isActionFile(raw) && /["']use server["']/.test(stripComments(raw));
}

export function checkActionSource(file: string, raw: string): Entry[] {
  const source = stripComments(raw);
  const all = exportsOf(source);
  if (all.length === 0) return [];
  return bodies(source, all, all).map((b) => ({ file, kind: "action", ...b }));
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === ".next") return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** Every route and action in apps/web/src, with whether each calls the guard. */
export function scanWebApp(srcDir: string): { entries: Entry[]; inlineUseServer: string[] } {
  const entries: Entry[] = [];
  const inlineUseServer: string[] = [];
  for (const path of walk(srcDir)) {
    if (!/\.(ts|tsx)$/.test(path) || /\.test\.tsx?$/.test(path)) continue;
    const rel = relative(srcDir, path).split(sep).join("/");
    const raw = readFileSync(path, "utf8");
    if (/^app\/(?:.*\/)?route\.ts$/.test(rel)) entries.push(...checkRouteSource(rel, raw));
    if (isActionFile(raw)) entries.push(...checkActionSource(rel, raw));
    else if (hasInlineUseServer(raw)) inlineUseServer.push(rel);
  }
  return { entries, inlineUseServer };
}

/** The routes among them, as "METHOD /api/path". */
export const routesOf = (entries: readonly Entry[]): string[] =>
  entries
    .filter((e) => e.kind === "route")
    .map((e) => `${e.name} /${e.file.replace(/^app\//, "").replace(/\/route\.ts$/, "")}`);
