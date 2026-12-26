import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

/** The lines of one service, from its name to the next service. */
function service(text: string, name: string): string {
  const lines = text.split("\n");
  const start = lines.indexOf(`  ${name}:`, lines.indexOf("services:"));
  if (start < 0) throw new Error(`no service ${name}`);
  const length = lines.slice(start + 1).findIndex((line) => /^( {2})?[a-z]/.test(line));
  return lines.slice(start, length < 0 ? undefined : start + 1 + length).join("\n");
}

describe("the database survives a health check that Docker cuts off", () => {
  // Without an init process Postgres is process 1 and inherits the leftover pg_isready. Its exit code 2 then looks like a
  // crashed server process, and Postgres restarts and drops every connection.
  it.each(["compose.yaml", "compose.prod.yaml", "compose.test.yaml"])(
    "%s gives it an init process",
    (file) => {
      const postgres = service(read(file), "postgres");
      expect(postgres).toMatch(/pg_isready/);
      expect(postgres).toMatch(/^ {4}init: true\b/m);
    },
  );
});
