import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { configSchema } from "../packages/core/src/config";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const coolify = read("compose.coolify.yaml");
const prod = read("compose.prod.yaml");
const pinned = (text: string) => [...text.matchAll(/image: (\S+@sha256:[0-9a-f]{64})/g)].map((m) => m[1]);

describe("a server keeps the Studio online while the mail server is down", () => {
  // Coolify's proxy sends nobody to an unhealthy container, and /api/health/ready fails with every mail outage.
  it.each([
    ["compose.prod.yaml", prod],
    ["compose.coolify.yaml", coolify],
  ])("%s asks the web container only whether it answers", (_, text) => {
    expect(text).toContain("http://127.0.0.1:3000/api/health/live");
    expect(text).not.toMatch(/fetch\([^)]*\/api\/health\/ready/);
  });
});

describe("compose.coolify.yaml", () => {
  it("builds nothing on the server and publishes no port", () => {
    expect(coolify).not.toMatch(/^\s+(build|ports):/m);
    expect(coolify.match(/ghcr\.io\/invizo\/pressizo-(web|worker):/g)).toHaveLength(3);
  });

  it("fetches the image again on every deployment, because `latest` moves", () => {
    expect(coolify.match(/pressizo-(web|worker):\S+\n(\s+#.*\n)?\s+pull_policy: always/g)).toHaveLength(3);
  });

  it("leaves every secret to Coolify and asks for the values only a person has", () => {
    for (const name of ["ENCRYPTION_KEY", "AUTH_SECRET", "POSTGRES_PASSWORD", "S3_SECRET_ACCESS_KEY"])
      expect(coolify, name).toMatch(new RegExp(`${name}: \\$\\{SERVICE_[A-Z0-9_]+\\}$`, "m"));
    const asked = [...coolify.matchAll(/\$\{([A-Z_]+):\?/g)].map((m) => m[1]);
    expect(asked.sort()).toEqual(["MAIL_FROM", "OWNER_EMAIL", "SMTP_HOST"]);
  });

  it("uses the same database and storage as compose.prod.yaml", () => {
    expect(pinned(coolify)).toHaveLength(2);
    expect(pinned(coolify)).toEqual(pinned(prod));
  });

  it("hands on the networks that may add a first comment", () => {
    expect(coolify).toContain("FIRST_COMMENT_NETWORKS: ${FIRST_COMMENT_NETWORKS:-}");
  });

  it("names only settings the Studio knows", () => {
    const env = coolify.split("x-hardening:")[0]!;
    const names = [...env.matchAll(/^ {2}([A-Z][A-Z0-9_]*):/gm)].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(20);
    expect(names.filter((n) => !(n in configSchema.shape))).toEqual([]);
  });
});

describe("compose.coolify-own-database.yaml", () => {
  const own = read("compose.coolify-own-database.yaml");
  const lines = (text: string) =>
    text.split("\n").filter((line) => line.trim() && !line.trimStart().startsWith("#"));

  it("differs from compose.coolify.yaml only in the database", () => {
    const [bundled, separate] = [lines(coolify), lines(own)];
    const start = bundled.indexOf("  postgres:");
    const service = bundled.slice(start, bundled.indexOf("  s3:"));
    const without = [...bundled.slice(0, start), ...bundled.slice(start + service.length)];
    expect(without.filter((line) => !separate.includes(line))).toEqual([
      "  DATABASE_URL: postgres://studio:${SERVICE_PASSWORD_64_POSTGRES}@postgres:5432/studio",
      "      postgres: { condition: service_healthy }",
      "  postgres-data:",
    ]);
    const added = separate.filter((line) => !bundled.includes(line));
    expect(added).toEqual([
      "  DATABASE_URL: ${DATABASE_URL:?Enter the internal address of your Postgres 17 database}",
      "x-with-database: &with-database [default, coolify]",
      "    networks: *with-database",
      "    networks: *with-database",
      "    networks: *with-database",
      "networks:",
      "  coolify:",
      "    external: true",
    ]);
  });
});
