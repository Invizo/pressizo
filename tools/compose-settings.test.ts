import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const root = new URL("..", import.meta.url).pathname;
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const compose = read("compose.yaml");
const listed = new Set(read(".env.example").match(/^[A-Z][A-Z0-9_]*(?==)/gm));

/** Values that belong to a container, not to the person who runs the Studio. */
const INSIDE = ["BACKUP_DIR: /backups", "RUSTFS_ADDRESS: 0.0.0.0:9000", 'SKIP_BUILD_TYPECHECK: "1"'];

/** Lines of a Compose file that fix something a person must be able to change, as `file:line text`. */
function fixedValues(file: string, text: string): string[] {
  return text.split("\n").flatMap((raw, i) => {
    const line = raw.replace(/(^|\s)#.*$/, "").trim();
    if (!line || INSIDE.some((allowed) => line.includes(allowed))) return [];
    const setting = /^[A-Z][A-Z0-9_]*:\s*(.+)$/.exec(line);
    const port = /^- "?(?:[\d.]+:)?([^:"]+|\$\{.*\}):\d+"?$/.exec(line);
    const bad =
      (setting && !/^\$\{[A-Z][A-Z0-9_]*:?\?.+\}$/.test(setting[1]!)) ||
      (port && !port[1]!.startsWith("${")) ||
      /^name: (?!\$\{)/.test(line) ||
      /\$\{[A-Z0-9_]+:?-/.test(line) ||
      /https?:\/\/(?!127\.0\.0\.1:9000\/health)/.test(line);
    return bad ? [`${file}:${i + 1} ${line}`] : [];
  });
}

describe("compose.yaml only names settings", () => {
  it("fixes no address, port, password, time zone or project name, and hides no default", () => {
    expect(fixedValues("compose.yaml", compose)).toEqual([]);
  });

  it.each([
    ["a port", '      - "127.0.0.1:3010:3000"'],
    ["a password", "      POSTGRES_PASSWORD: studio"],
    ["a time zone", "    WORKSPACE_TIME_ZONE: Asia/Dhaka"],
    ["an address", "    APP_URL: http://localhost:3010"],
    ["a hidden default", "    S3_BUCKET: ${S3_BUCKET:-studio-media}"],
    ["a project name", "name: my-studio"],
  ])("finds %s and names the file and the line", (_what, line) => {
    expect(fixedValues("compose.yaml", `# one\n${line}\n`)).toEqual([`compose.yaml:2 ${line.trim()}`]);
  });

  it("lists every setting it asks for in .env.example", () => {
    const asked = [...compose.matchAll(/(?<!\$)\$\{([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]!);
    expect(asked.length).toBeGreaterThan(15);
    expect(asked.filter((name) => !listed.has(name))).toEqual([]);
  });

  it("publishes on this computer only, and not the database", () => {
    const published = [...compose.matchAll(/^\s+- "(.+):\d+"$/gm)].map((m) => m[1]!);
    expect(published).toHaveLength(3);
    for (const port of published) expect(port).toMatch(/^127\.0\.0\.1:\$\{(STUDIO|STORAGE|MAIL)_PORT:/);
  });
});

const hasCompose = spawnSync("docker", ["compose", "version"]).status === 0;

describe.skipIf(!hasCompose)("Docker Compose reads the settings", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "studio-compose-"));
  copyFileSync(path.join(root, "compose.yaml"), path.join(folder, "compose.yaml"));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  const worked = {
    APP_URL: "http://localhost:3020",
    S3_PUBLIC_ENDPOINT: "http://localhost:9020",
    WEBHOOK_BASE_URL: "",
    TRUST_PROXY: "false",
  };
  const settings = read(".env.example")
    .replace(/^STUDIO_PORT=.*/m, "STUDIO_PORT=3020")
    .replace(/^POSTGRES_PASSWORD=.*/m, "POSTGRES_PASSWORD=database-secret")
    .replace(/^S3_SECRET_ACCESS_KEY=.*/m, "S3_SECRET_ACCESS_KEY=storage-secret")
    .replace(/^WORKSPACE_TIME_ZONE=.*/m, "WORKSPACE_TIME_ZONE=Asia/Dhaka");
  const config = (text: string) => {
    writeFileSync(path.join(folder, ".env.local"), text);
    const { PATH, HOME } = process.env;
    return execFileSync("docker", ["compose", "--env-file", ".env.local", "config", "--format", "json"], {
      cwd: folder,
      encoding: "utf8",
      stdio: "pipe",
      env: { PATH, HOME, NODE_ENV: "test", ...worked },
    });
  };

  it("hands each one to the service that needs it, and one password to both sides", () => {
    const { name, services } = JSON.parse(config(settings));
    expect(name).toBe("invizo-studio");
    expect(services.web.ports[0]).toMatchObject({ host_ip: "127.0.0.1", published: "3020", target: 3000 });
    for (const app of ["migrate", "web", "worker"]) {
      expect(services[app].environment).toMatchObject({
        ...worked,
        DATABASE_URL: "postgres://studio:database-secret@postgres:5432/studio",
        S3_SECRET_ACCESS_KEY: "storage-secret",
        SMTP_HOST: "mailpit",
        WORKSPACE_TIME_ZONE: "Asia/Dhaka",
      });
    }
    expect(services.postgres.environment.POSTGRES_PASSWORD).toBe("database-secret");
    expect(services.s3.environment.RUSTFS_SECRET_KEY).toBe("storage-secret");
  });

  it("stops without a setting, names it and says how to create it", () => {
    let message = "";
    try {
      config(settings.replace(/^S3_SECRET_ACCESS_KEY=.*\n/m, ""));
    } catch (error) {
      message = String((error as { stderr: string }).stderr);
    }
    expect(message).toContain("S3_SECRET_ACCESS_KEY");
    expect(message).toContain("openssl rand -hex 32");
  });
});
