import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { configSchema } from "../packages/core/src/config";

const root = new URL("..", import.meta.url).pathname;
const read = (file: string) => readFileSync(`${root}${file}`, "utf8");
const files = execFileSync(
  "git",
  ["ls-files", "apps", "packages", "compose.yaml", "compose.prod.yaml", ".env.example"],
  { cwd: root, encoding: "utf8" },
)
  .split("\n")
  .filter((f) => /\.(tsx?|mjs|yaml|example)$/.test(f) && !/\.test\.|\/testing\/|fixture/.test(f));
const containing = (pattern: RegExp) =>
  files.flatMap((f) =>
    read(f)
      .split("\n")
      .flatMap((line, i) => (pattern.test(line) ? [`${f}:${i + 1}`] : [])),
  );
const example = new Set(read(".env.example").match(/^[A-Z][A-Z0-9_]*(?==)/gm));

describe("the workspace time zone comes from the settings", () => {
  const zones = Intl.supportedValuesOf("timeZone").filter((z) => z.includes("/"));
  /** A zone used as a value: a whole string in quotes, a fallback in Compose, or the value of a setting. */
  const fixed = new RegExp(`(["'\`]|:-|=)(${zones.join("|")})(["'\`}]|$)`);

  it("looks at the product code", () => {
    expect(files).toContain("packages/core/src/config.ts");
    expect(fixed.test('const ZONE = "Asia/Dhaka";')).toBe(true);
    expect(fixed.test("${WORKSPACE_TIME_ZONE:-Asia/Dhaka}")).toBe(true);
  });

  it("has no time zone built in", () => {
    expect(containing(fixed)).toEqual([]);
  });

  it("no server has to name one: an Owner chooses it in Settings", () => {
    expect(read("compose.yaml")).not.toContain("WORKSPACE_TIME_ZONE");
    expect(read("compose.prod.yaml")).toContain("WORKSPACE_TIME_ZONE: ${WORKSPACE_TIME_ZONE:-}");
    expect(read("docs/deploy-coolify.md")).toMatch(/\| `WORKSPACE_TIME_ZONE`\s+\| no /);
  });
});

describe("nobody's own address is built in", () => {
  it("names no address of the company that made the Studio", () => {
    expect(containing(/invizo\.(io|com|de|ai)\b/i)).toEqual([]);
  });
});

describe("the guides describe the setup that exists", () => {
  // Internal notes are kept as written. The list of them exists only where they do.
  const lists = `${root}tools/public-files.json`;
  const internal: string[] = existsSync(lists) ? JSON.parse(readFileSync(lists, "utf8")).leftOut : [];
  const guides = execFileSync("git", ["ls-files", "*.md"], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter(
      (f) =>
        f && !f.startsWith(".") && !internal.some((i) => f === i || (i.endsWith("/") && f.startsWith(i))),
    );

  it("only the local guide names the files of the older setup, to say that they are not used", () => {
    expect(guides).toContain("README.md");
    const old = /init-env\.sh|webhook-tunnel\.sh|compose\.local\.yaml|localhost:(3000|8025|9000)\b/;
    expect(guides.filter((f) => old.test(read(f)))).toEqual(["docs/run-locally.md"]);
  });

  it("every setting the local guide names is in .env.example", () => {
    const named = read("docs/run-locally.md").match(/\b[A-Z][A-Z0-9]*(_[A-Z0-9]+)+\b/g) ?? [];
    expect(named.length).toBeGreaterThan(10);
    expect([...new Set(named)].filter((n) => !example.has(n))).toEqual([]);
  });
});

describe("every setting can be found in .env.example", () => {
  /** Set by the build, by Next.js or for one command, never by the person who runs the Studio. */
  const internal = new Set([
    "NEXT_RUNTIME",
    "SKIP_BUILD_TYPECHECK",
    "COMPONENT_GALLERY",
    "VITEST",
    "MOCK_PROVIDERS",
    "WORKER_HEARTBEAT_FILE",
    "RESTORE_DATABASE_URL",
    // Settings of the customer's website, in the sample code of the guide.
    "PRESSIZO_URL",
    "PRESSIZO_CONTENT_KEY",
  ]);

  it("each setting the Studio checks at the start", () => {
    const missing = Object.keys(configSchema.shape).filter((n) => !example.has(n) && !internal.has(n));
    expect(missing).toEqual([]);
  });

  it("each setting the code reads by itself", () => {
    const names = files
      .filter((f) => /^(apps|packages)\//.test(f))
      .flatMap((f) => [...read(f).matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]!));
    expect(names.length).toBeGreaterThan(5);
    expect([...new Set(names)].filter((n) => !example.has(n) && !internal.has(n))).toEqual([]);
  });
});
