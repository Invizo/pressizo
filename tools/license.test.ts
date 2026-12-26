import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

it("every package names the license whose text is in LICENSE", () => {
  expect(read("LICENSE")).toMatch(/^\s*GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3, 19 November 2007/);
  const packages = ["package.json", ...globSync("{apps,packages,tools}/*/package.json", { cwd: root })];
  expect(packages.length).toBeGreaterThan(5);
  for (const file of packages) expect(JSON.parse(read(file)).license, file).toBe("AGPL-3.0-only");
});
