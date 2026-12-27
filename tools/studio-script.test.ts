import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../packages/core/src/config";

const root = new URL("..", import.meta.url).pathname;
let folder: string;

/** Docker as the script sees it: the volumes and the running projects of the test, and a note of every start. */
const DOCKER = `#!/bin/sh
case "$1" in
  info) exit 0 ;;
  volume) printf '%s\\n' $FAKE_VOLUMES ;;
  ps) for p in $FAKE_RUNNING; do case "$*" in *"project=$p") echo id ;; esac; done ;;
  compose)
    echo "$*" >> "$FAKE_LOG"
    case "$*" in
      *" up "*) printf '%s\\n' "APP_URL=$APP_URL" "S3_PUBLIC_ENDPOINT=$S3_PUBLIC_ENDPOINT" "TRUST_PROXY=$TRUST_PROXY" "WEBHOOK_BASE_URL=$WEBHOOK_BASE_URL" >> "$FAKE_LOG" ;;
      *printenv*) echo "$FAKE_APP_URL" ;;
    esac ;;
esac
`;
/** cloudflared keeps its configuration file for the test and then ends, or waits to be stopped. */
const CLOUDFLARED = `#!/bin/sh
echo "$*" >> "$FAKE_LOG"
while [ $# -gt 0 ]; do [ "$1" = --config ] && cp "$2" "$FAKE_LOG.yml"; shift; done
[ -z "$FAKE_WAIT" ] || exec sleep 30
`;

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "studio-script-"));
  for (const dir of ["tools", "bin"]) mkdirSync(path.join(folder, dir));
  for (const file of ["tools/studio.sh", ".env.example", "compose.yaml"])
    copyFileSync(path.join(root, file), path.join(folder, file));
  for (const [name, text] of Object.entries({ docker: DOCKER, cloudflared: CLOUDFLARED })) {
    writeFileSync(path.join(folder, "bin", name), text);
    chmodSync(path.join(folder, "bin", name), 0o755);
  }
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const file = (name: string) => readFileSync(path.join(folder, name), "utf8");
const put = (name: string, text: string) => writeFileSync(path.join(folder, name), text);
const log = () => (existsSync(path.join(folder, "log")) ? file("log") : "");
const environment = (more: Record<string, string> = {}) => ({
  NODE_ENV: "test" as const,
  PATH: `${folder}/bin:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin`,
  HOME: folder,
  TMPDIR: folder,
  FAKE_LOG: path.join(folder, "log"),
  FAKE_VOLUMES: "",
  FAKE_RUNNING: "",
  ...more,
});
function studio(args: string, more: Record<string, string> = {}) {
  const run = spawnSync("bash", ["tools/studio.sh", ...args.split(" ")], {
    cwd: folder,
    encoding: "utf8",
    env: environment(more),
  });
  return { code: run.status, out: run.stdout + run.stderr };
}
/** The last value of a setting, as written. */
const setting = (name: string, text = file(".env.local")) =>
  [...text.matchAll(new RegExp(`^${name}=(.*)$`, "gm"))].at(-1)?.[1];
const change = (name: string, value: string) =>
  put(
    ".env.local",
    file(".env.local").replace(new RegExp(`^${name}=.*$`, "m"), () => `${name}=${value}`),
  );
const LOCAL = "invizo-studio-local_postgres-data";
const PLAIN = "invizo-studio_postgres-data";

describe("a new Studio", () => {
  it("gets .env.local with every setting, its own keys and the time zone of this computer", () => {
    const { code, out } = studio("init");
    expect(out).toContain("Created .env.local");
    expect(code).toBe(0);
    const names = (text: string) => text.match(/^[A-Z][A-Z0-9_]*(?==)/gm);
    expect(names(file(".env.local"))).toEqual(names(file(".env.example")));
    expect(Buffer.from(setting("ENCRYPTION_KEY")!, "base64")).toHaveLength(32);
    for (const name of ["AUTH_SECRET", "POSTGRES_PASSWORD", "S3_SECRET_ACCESS_KEY"]) {
      expect(setting(name)).toMatch(/^[0-9a-f]{64}$/);
      expect(out).not.toContain(setting(name)!);
    }
    expect(out).not.toContain(setting("ENCRYPTION_KEY")!);
    expect(setting("OWNER_EMAIL")).toBe("owner@example.com");
    expect(setting("WORKSPACE_TIME_ZONE")).toMatch(/^(\w+(\/[\w/+-]+)?)?$/);
    expect(file(".env.local")).not.toMatch(/^[A-Z_]+=replace-with/m);
    expect(statSync(path.join(folder, ".env.local")).mode & 0o777).toBe(0o600);
  });

  it("is a file the Studio starts with", () => {
    studio("init");
    change("WORKSPACE_TIME_ZONE", "Asia/Dhaka");
    const env = Object.fromEntries(
      [...file(".env.local").matchAll(/^([A-Z][A-Z0-9_]*)=(.*)$/gm)].map((m) => [m[1]!, m[2]!]),
    );
    const cfg = loadConfig({
      ...env,
      APP_URL: "http://localhost:3010",
      DATABASE_URL: "postgres://a:b@postgres/c",
    });
    expect(cfg.BLOG_BASE_URL).toBeUndefined();
    expect(cfg.WORKSPACE_TIME_ZONE).toBe("Asia/Dhaka");
  });

  it("keeps a file that is there already", () => {
    put(".env.local", "OWNER_NAME=Mine\n");
    expect(studio("init").code).toBe(1);
    expect(file(".env.local")).toBe("OWNER_NAME=Mine\n");
  });

  it("is refused when Docker holds the data of a Studio of that name: new keys could not open it", () => {
    const { code, out } = studio("up", { FAKE_VOLUMES: PLAIN });
    expect(code).toBe(1);
    expect(out).toContain("--project");
    expect(existsSync(path.join(folder, ".env.local"))).toBe(false);
    expect(log()).toBe("");
    expect(studio("up --project second", { FAKE_VOLUMES: PLAIN }).code).toBe(0);
    expect(setting("COMPOSE_PROJECT_NAME")).toBe("second");
  });
});

describe("a Studio with an old .env", () => {
  const OLD = [
    "NODE_ENV=production",
    "APP_URL=http://localhost:9999",
    "DATABASE_URL=postgres://studio:studio@localhost:5432/studio",
    "ENCRYPTION_KEY=old-key-base64+/with=signs==",
    'AUTH_SECRET="quoted # not a comment"',
    "OWNER_EMAIL=me@example.com # my address",
    "OWNER_NAME=Tom & Ann \\1 $HOME",
    "S3_SECRET_ACCESS_KEY=never-used",
    "S3_BUCKET=old-bucket",
    "GITHUB_APP_ID=",
    "GITHUB_APP_SLUG=",
    "GITHUB_WEBHOOK_SECRET=",
    "WEBHOOK_BASE_URL=https://hook.example.com",
    "BLUESKY_ENABLED=",
    "MY_OWN_SETTING=kept",
    "GITHUB_APP_ID=4711",
    "GITHUB_APP_SLUG=my-app",
    "GITHUB_WEBHOOK_SECRET=hook-secret",
    'GITHUB_APP_PRIVATE_KEY="-----BEGIN KEY-----\nAPP_URL=inside-the-key\n-----END KEY-----"',
    "LOG_LEVEL=debug",
    "",
  ].join("\n");

  it("keeps its keys, its database password and its own values, takes the last of two, and prints no value", () => {
    put(".env", OLD);
    const { code, out } = studio("up", { FAKE_VOLUMES: LOCAL });
    expect(code, out).toBe(0);
    expect(file(".env")).toBe(OLD);
    expect(setting("ENCRYPTION_KEY")).toBe("old-key-base64+/with=signs==");
    expect(setting("AUTH_SECRET")).toBe('"quoted # not a comment"');
    expect(setting("OWNER_EMAIL")).toBe("me@example.com # my address");
    expect(setting("OWNER_NAME")).toBe("Tom & Ann \\1 $HOME");
    expect(setting("GITHUB_WEBHOOK_SECRET")).toBe("hook-secret");
    expect(setting("BLUESKY_ENABLED")).toBe("");
    expect(setting("MY_OWN_SETTING")).toBe("kept");
    expect(setting("LOG_LEVEL")).toBe("debug");
    expect(file(".env.local")).toContain(
      'GITHUB_APP_PRIVATE_KEY="-----BEGIN KEY-----\nAPP_URL=inside-the-key\n-----END KEY-----"\n',
    );
    expect(setting("S3_BUCKET")).toBe("old-bucket");
    expect(setting("POSTGRES_PASSWORD")).toBe("studio");
    expect(setting("WORKSPACE_TIME_ZONE")).toBe("Europe/Berlin");
    expect(out).toContain("GITHUB_APP_ID GITHUB_APP_SLUG GITHUB_WEBHOOK_SECRET");
    for (const secret of ["old-key", "quoted", "hook-secret", "4711", "BEGIN KEY", "never-used"])
      expect(out).not.toContain(secret);
  });

  it("does not take what the old Compose file set itself, and replaces the printed storage password", () => {
    put(".env", OLD);
    studio("up", { FAKE_VOLUMES: LOCAL });
    expect(setting("NODE_ENV")).toBe("development");
    expect(setting("DATABASE_URL")).toContain("@postgres:5432/");
    expect(setting("S3_SECRET_ACCESS_KEY")).toMatch(/^[0-9a-f]{64}$/);
    expect(log()).toContain("APP_URL=http://localhost:3010\nS3_PUBLIC_ENDPOINT=http://localhost:9010\n");
  });

  it("leaves the App of .env out where compose.local.yaml did, and uses the App saved in the Studio", () => {
    put(".env", OLD);
    expect(studio("up", { FAKE_VOLUMES: LOCAL }).out).toContain("Integrations page");
    expect([setting("GITHUB_APP_ID"), setting("GITHUB_APP_SLUG")]).toEqual(["", ""]);
    expect(setting("COMPOSE_PROJECT_NAME")).toBe("invizo-studio-local");
  });

  it("keeps the App and the ports of the other project", () => {
    put(".env", OLD);
    studio("up", { FAKE_VOLUMES: PLAIN });
    expect([setting("GITHUB_APP_ID"), setting("GITHUB_APP_SLUG")]).toEqual(["4711", "my-app"]);
    expect([setting("STUDIO_PORT"), setting("STORAGE_PORT"), setting("MAIL_PORT")]).toEqual([
      "3000",
      "9000",
      "8025",
    ]);
  });

  it("takes the running one of two, and asks when none runs", () => {
    put(".env", OLD);
    const both = `${PLAIN} ${LOCAL}`;
    const asked = studio("up", { FAKE_VOLUMES: both });
    expect(asked.code).toBe(1);
    expect(asked.out).toContain("--project invizo-studio");
    expect(existsSync(path.join(folder, ".env.local"))).toBe(false);
    expect(studio("up", { FAKE_VOLUMES: both, FAKE_RUNNING: "invizo-studio-local" }).code).toBe(0);
    expect(setting("COMPOSE_PROJECT_NAME")).toBe("invizo-studio-local");
  });

  it("takes the host name of the old webhook tunnel for the new one", () => {
    put(".env", OLD);
    studio("up", { FAKE_VOLUMES: LOCAL });
    expect(setting("TUNNEL_HOST")).toBe("hook.example.com");
    expect(log()).toContain("WEBHOOK_BASE_URL=https://hook.example.com");
  });
});

describe("start, status and stop", () => {
  it("answers at the port of the settings, without a change to the file", () => {
    studio("init");
    change("STUDIO_PORT", "3020");
    const before = file(".env.local");
    const { out } = studio("up");
    expect(out).toContain("http://localhost:3020");
    expect(out).toContain("http://localhost:8125");
    expect(log()).toContain("APP_URL=http://localhost:3020");
    expect(log()).toContain("TRUST_PROXY=false");
    expect(file(".env.local")).toBe(before);
  });

  it("builds the images, and never with --no-build", () => {
    studio("init");
    studio("up");
    studio("up --no-build");
    // Without a word about building, Compose builds an image that is missing.
    expect(log().match(/ up .*/g)).toEqual([" up -d --build --wait", " up -d --no-build --wait"]);
  });

  it("uses a bucket of your own when its address is in the settings", () => {
    studio("init");
    change("S3_PUBLIC_ENDPOINT", "https://files.example.net");
    studio("up");
    expect(log()).toContain("S3_PUBLIC_ENDPOINT=https://files.example.net");
  });

  it("stops, shows the address it runs at, and passes any other command on", () => {
    studio("init");
    expect(studio("status", { FAKE_APP_URL: "https://studio-dev.example.com" }).out).toContain(
      "https://studio-dev.example.com",
    );
    expect(studio("status").out).toContain("not running");
    expect(studio("down").code).toBe(0);
    studio("compose logs -f web");
    expect(log()).toMatch(/ -f compose\.yaml down\n/);
    expect(log()).toMatch(/ -f compose\.yaml logs -f web\n/);
  });

  it("explains itself, and refuses an unknown option", () => {
    expect(studio("help")).toMatchObject({ code: 0 });
    expect(studio("help").out).toContain("tools/studio.sh up --tunnel");
    expect(studio("start").code).toBe(2);
    expect(studio("up --tunel").code).toBe(1);
  });
});

describe("the tunnel", () => {
  const ready = () => {
    studio("init");
    change("TUNNEL_NAME", "my-studio");
    change("TUNNEL_HOST", "studio-dev.example.com");
    change("TUNNEL_FILES_HOST", "studio-dev-files.example.com");
  };

  it("lists the steps and starts nothing while no host name is set", () => {
    studio("init");
    const { code, out } = studio("up --tunnel");
    expect(code).toBe(1);
    expect(out).toContain("cloudflared tunnel create");
    expect(out).toContain("TUNNEL_FILES_HOST=");
    expect(log()).toBe("");
  });

  it("makes the Studio and its files public, and nothing else", () => {
    ready();
    const before = file(".env.local");
    const { code, out } = studio("up --tunnel");
    expect(code, out).toBe(0);
    expect(log()).toContain(
      "APP_URL=https://studio-dev.example.com\nS3_PUBLIC_ENDPOINT=https://studio-dev-files.example.com\nTRUST_PROXY=true\n",
    );
    expect(file("log.yml")).toBe(`ingress:
  - hostname: studio-dev.example.com
    service: http://localhost:3010
  - hostname: studio-dev-files.example.com
    service: http://localhost:9010
  - service: http_status:404
`);
    expect(log()).toMatch(/tunnel --no-autoupdate --config \S+ run my-studio/);
    expect(out).toContain("tools/studio.sh up");
    expect(file(".env.local")).toBe(before);
  });

  it("goes back to the local address with the next start", () => {
    ready();
    studio("up --tunnel");
    studio("up");
    expect(log().trimEnd().split("\n").slice(-4)).toEqual([
      "APP_URL=http://localhost:3010",
      "S3_PUBLIC_ENDPOINT=http://localhost:9010",
      "TRUST_PROXY=false",
      "WEBHOOK_BASE_URL=https://studio-dev.example.com",
    ]);
  });

  it("lets only GitHub's webhook in with --webhook-only", () => {
    ready();
    change("TUNNEL_FILES_HOST", "");
    studio("up --webhook-only");
    expect(log()).toContain("APP_URL=http://localhost:3010");
    expect(file("log.yml")).toBe(`ingress:
  - hostname: studio-dev.example.com
    path: ^/api/github/webhook$
    service: http://localhost:3010
  - service: http_status:404
`);
  });

  it("needs no second name when the files are in a bucket at a provider", () => {
    ready();
    change("TUNNEL_FILES_HOST", "");
    change("S3_PUBLIC_ENDPOINT", "https://files.example.net");
    expect(studio("up --tunnel").code).toBe(0);
    expect(file("log.yml")).not.toContain("9010");
    expect(log()).toContain("S3_PUBLIC_ENDPOINT=https://files.example.net");
  });

  it.each([
    ["S3_SECRET_ACCESS_KEY", "studio-local-secret"],
    ["S3_SECRET_ACCESS_KEY", "replace-with-storage-secret"],
    ["AUTH_SECRET", '"replace-with-at-least-32-random-characters"'],
  ])("does not start while %s is printed in the repository", (name, known) => {
    ready();
    change(name, known);
    const { code, out } = studio("up --tunnel");
    expect(code).toBe(1);
    expect(out).toContain(name);
    expect(out).toContain("openssl rand -hex 32");
    expect(out).not.toContain(known);
    expect(log()).toBe("");
  });

  it.each(["https://studio-dev.example.com", "studio", "a.example.com\n  - service: x"])(
    "refuses %j as a host name",
    (host) => {
      ready();
      change("TUNNEL_HOST", JSON.stringify(host).replaceAll("\\n", "\n"));
      expect(studio("up --tunnel").code).toBe(1);
      expect(log()).toBe("");
    },
  );

  it("ends with the command that started it, and leaves no file behind", async () => {
    ready();
    const child = spawn("bash", ["tools/studio.sh", "up", "--tunnel"], {
      cwd: folder,
      env: environment({ FAKE_WAIT: "1" }),
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    const ended = new Promise((resolve) => child.on("exit", resolve));
    await expect.poll(() => existsSync(path.join(folder, "log.yml")), { timeout: 15_000 }).toBe(true);
    child.kill("SIGTERM");
    expect(await ended).toBe(130);
    expect(out).toContain("The tunnel is closed.");
    const config = /--config (\S+)/.exec(log())![1]!;
    expect(existsSync(config)).toBe(false);
  });
});
