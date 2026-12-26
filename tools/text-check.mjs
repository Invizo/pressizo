#!/usr/bin/env node
// Fails when any source file, message catalogue or doc contains an em dash (U+2014).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.argv[2] ?? process.cwd();
const SKIP_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  "dist",
  ".claude",
  "test-results",
  "playwright-report",
  ".pnpm-store",
]);
const EXTENSIONS = /\.(ts|tsx|js|mjs|cjs|json|md|mdx|css|yaml|yml|html|txt|sql)$/;
const EM_DASH = "\u2014";
const SELF = "tools/text-check.mjs";
/** Written by `next dev` while it runs, ignored by git. */
const GENERATED = "apps/web/AGENTS.md";

const problems = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) walk(path);
    else if (EXTENSIONS.test(name) && name !== "pnpm-lock.yaml") check(path);
  }
}

function check(path) {
  const rel = relative(root, path);
  if (rel === SELF || rel === GENERATED) return;
  const lines = readFileSync(path, "utf8").split("\n");
  lines.forEach((line, i) => {
    if (line.includes(EM_DASH)) problems.push(`${rel}:${i + 1}: em dash found`);
  });
}

walk(root);

if (problems.length > 0) {
  console.error(problems.join("\n"));
  console.error(
    `\nText check failed: ${problems.length} em dash(es). Use a comma, colon or full stop instead.`,
  );
  process.exit(1);
}
console.log("Text check passed: no em dashes.");
