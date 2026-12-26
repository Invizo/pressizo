import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
/** Settings for a server: everything before the part that is only for a Studio on one's own computer. */
const [forServer, forOwnComputer] = read(".env.example").split("# --- Only on your own computer");
const names = forServer!.split("\n").flatMap((line) => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1] ?? []);

describe("deployment documents cover every setting", () => {
  it("finds the settings in .env.example", () => {
    expect(names.length).toBeGreaterThan(50);
    expect(names).toContain("TRUST_PROXY");
    expect(forOwnComputer).toContain("STUDIO_PORT=");
  });

  it("docs/deploy-coolify.md explains every variable in .env.example", () => {
    const doc = read("docs/deploy-coolify.md");
    const missing = names.filter((n) => !doc.includes(`\`${n}\``));
    expect(missing).toEqual([]);
  });

  it("compose.prod.yaml passes every variable in .env.example to the app", () => {
    const compose = read("compose.prod.yaml");
    const missing = names.filter((n) => !new RegExp(`^\\s+${n}:`, "m").test(compose));
    expect(missing).toEqual([]);
  });

  it("the owner-only steps are listed under one heading", () => {
    const doc = read("docs/deploy-coolify.md");
    expect(doc).toContain("## Steps only the owner can do");
    for (const step of ["DNS", "SMTP", "GitHub App", "ENCRYPTION_KEY", "TRUST_PROXY=true", "developer app"]) {
      const section = doc.split("## Steps only the owner can do")[1]!.split("\n## ")[0]!;
      expect(section, step).toContain(step);
    }
  });
});
