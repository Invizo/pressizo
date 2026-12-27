#!/usr/bin/env node
// Runs browser specs without building Docker images: the production build of Next.js, the worker and the mock servers
// run as programs on this computer, next to a throwaway Postgres, S3 and Mailpit. Settings come from compose.test.yaml.
//   pnpm e2e:local accounts                      one width (desktop, light)
//   pnpm e2e:local accounts calendar --mobile    the phone width instead
//   pnpm e2e:local accounts --both               both widths
//   pnpm e2e:local accounts -g "connect"         further options go to Playwright
// Every run has its own ports, database and containers. Logs: test-results/e2e-local/. Two runs at once need two
// worktrees, because the build and the saved sign-in belong to the checkout.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { generateKeyPairSync } from "node:crypto";
import {
  answers,
  composeConfig,
  freePort,
  isStopping,
  pgTools,
  root,
  runMain,
  service,
  sh,
  start,
  tail,
  waitFor,
} from "./local/run.mjs";

const args = process.argv.slice(2);
const LIMIT = Number(process.env.E2E_LIMIT_SECONDS ?? 300);
const logs = path.join(root, "test-results/e2e-local");
const bin = (name) => path.join(root, "node_modules/.bin", name);

const specs = [];
const rest = [];
for (const arg of args.filter((a) => a !== "--mobile" && a !== "--both")) {
  if (rest.length === 0 && !arg.startsWith("-")) specs.push(arg);
  else rest.push(arg);
}
const widths = args.includes("--both")
  ? ["desktop", "mobile"]
  : [args.includes("--mobile") ? "mobile" : "desktop"];

/** The Playwright projects that hold a spec at the chosen widths (playwright.config.ts). */
function projectsFor(spec) {
  const [desktop, mobile] =
    /github-create|network-setup|post-storage|time-zone|website-api|post-websites/.test(spec)
      ? ["setup-stack-desktop-light", "setup-stack-mobile-dark"]
      : /story/.test(spec)
        ? ["story-1280-light", "story-390-dark"]
        : ["desktop-light", "mobile-dark"];
  return widths.map((w) => (w === "desktop" ? desktop : mobile));
}

runMain(async () => {
  const known = readdirSync(path.join(root, "e2e"))
    .filter((f) => f.endsWith(".spec.ts"))
    .map((f) => f.replace(".spec.ts", ""));
  const unknown = specs.filter((s) => !known.includes(s));
  if (!specs.length || unknown.length) {
    console.error(
      `${unknown.length ? `No such spec: ${unknown.join(", ")}` : "Name at least one spec"}. Specs: ${known.join(", ")}`,
    );
    return 2;
  }
  mkdirSync(logs, { recursive: true });
  const from = Date.now();
  const step = (text) =>
    console.log(`${String(Math.round((Date.now() - from) / 1000)).padStart(3)}s ${text}`);

  const config = await composeConfig();
  const [web, webSetup, mocks, mocksSetup, pg, s3, mail] = await Promise.all([
    freePort(),
    freePort(),
    freePort(),
    freePort(),
    service(config, "postgres", [5432]),
    service(config, "s3", [9000]),
    service(config, "mailpit", [1025, 8025]),
    build(),
  ]);
  step("services and build ready");

  const swap = [
    ["http://localhost:3000", `http://localhost:${web}`],
    ["http://web:3000", `http://localhost:${web}`],
    ["http://localhost:3001", `http://localhost:${webSetup}`],
    ["http://localhost:4010", `http://localhost:${mocksSetup}`],
    ["http://mocks:4010", `http://localhost:${mocks}`],
    ["postgres:5432", `127.0.0.1:${pg[5432]}`],
    ["http://s3:9000", `http://127.0.0.1:${s3[9000]}`],
    ["http://mailpit:8025", `http://127.0.0.1:${mail[8025]}`],
  ];
  const key = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  }).privateKey;
  const heartbeat = path.join(tmpdir(), `studio-e2e-heartbeat-${process.pid}`);
  const backups = mkdtempSync(path.join(tmpdir(), "studio-e2e-backups-"));
  const envOf = (name, extra = {}) => {
    const env = {};
    for (const [k, v] of Object.entries(config.services[name].environment ?? {}))
      env[k] = swap.reduce((text, [a, b]) => text.replaceAll(a, b), String(v));
    if ("SMTP_HOST" in env) Object.assign(env, { SMTP_HOST: "127.0.0.1", SMTP_PORT: String(mail[1025]) });
    delete env.NODE_OPTIONS; // the memory limit of the 4 GB Docker gate
    env.BACKUP_DIR = backups;
    return { ...env, ...extra };
  };
  const program = (name, command, commandArgs, env, cwd = root) => {
    const { done } = start(command, commandArgs, { env, cwd, log: path.join(logs, `${name}.log`) });
    done.then(
      (code) =>
        code &&
        !isStopping() &&
        step(`${name} ended with code ${code}, see test-results/e2e-local/${name}.log`),
    );
  };

  await sh("pnpm", ["-s", "--filter", "@studio/core", "db:migrate"], {
    env: { ...process.env, ...envOf("migrate") },
  });
  const tsx = path.join(root, "tools/mock-servers/node_modules/.bin/tsx");
  for (const [name, port, app] of [
    ["mocks", mocks, web],
    ["mocks-setup", mocksSetup, webSetup],
  ])
    program(name, tsx, ["tools/mock-servers/src/server.ts"], {
      ...envOf(name),
      MOCK_PORT: String(port),
      GITHUB_SETUP_URL: `http://localhost:${app}/api/github/callback`,
    });
  await Promise.all(
    [mocks, mocksSetup].map((p) => waitFor("mocks", answers(`http://localhost:${p}/health`))),
  );

  const server = path.join(root, "apps/web/.next/standalone/apps/web/server.js");
  program("web", "node", [server], envOf("web", { PORT: String(web), GITHUB_APP_PRIVATE_KEY: key }));
  program("web-setup", "node", [server], envOf("web-setup", { PORT: String(webSetup) }));
  program(
    "worker",
    "pnpm",
    ["-s", "--filter", "@studio/worker", "start"],
    envOf("worker", { GITHUB_APP_PRIVATE_KEY: key, WORKER_HEARTBEAT_FILE: heartbeat, ...pgTools() }),
  );
  await Promise.all([
    ...[web, webSetup].map((p) => waitFor("web", answers(`http://localhost:${p}/api/health/live`))),
    waitFor("worker", async () => {
      if (!existsSync(heartbeat)) throw new Error("no heartbeat yet");
    }),
  ]);
  step("app ready");

  const projects = [...new Set(specs.flatMap(projectsFor))];
  const log = path.join(logs, "playwright.log");
  const exit = await start(
    bin("playwright"),
    [
      "test",
      ...specs.map((s) => `/${s}.spec.ts`),
      ...projects.map((p) => `--project=${p}`),
      "--reporter=list",
      ...rest,
    ],
    { env: envOf("test"), log },
  ).done;
  rmSync(heartbeat, { force: true });
  rmSync(backups, { recursive: true, force: true });
  console.log(tail(log, exit === 0 ? 6 : 60));
  step(exit === 0 ? "passed" : "FAILED");
  return exit;
}, LIMIT);

/** A production build with Next.js's own cache. Types are `pnpm check`'s job. */
async function build() {
  const log = path.join(logs, "build.log");
  const app = path.join(root, "apps/web");
  const { done } = start("pnpm", ["-s", "build"], { cwd: app, env: { SKIP_BUILD_TYPECHECK: "1" }, log });
  if ((await done) !== 0) throw new Error(`next build failed\n${tail(log, 40)}`);
  const target = path.join(app, ".next/standalone/apps/web/.next/static");
  rmSync(target, { recursive: true, force: true });
  cpSync(path.join(app, ".next/static"), target, { recursive: true });
}
