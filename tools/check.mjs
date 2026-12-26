#!/usr/bin/env node
// Checks a change in one command, everything side by side:
//   pnpm check                     what is not committed yet, or the last commit when everything is
//   pnpm check --base build/studio everything since that branch
//   pnpm check --all               lint, types, texts, format and every unit test (no integration tests)
//   pnpm check --every-int         also every integration test, when the change can affect all of them
// Tests are chosen by what imports the changed files. Tests that read files from disk are not reachable that way, so
// they always run. Integration tests get their own Postgres, S3 and Mailpit and need Docker. Logs: test-results/check/.
import { existsSync, lstatSync, mkdirSync } from "node:fs";
import path from "node:path";
import { composeConfig, pgTools, root, runMain, service, sh, start, tail } from "./local/run.mjs";

const args = process.argv.slice(2);
const all = args.includes("--all");
const baseArg = args.includes("--base") ? args[args.indexOf("--base") + 1] : undefined;
const LIMIT = Number(process.env.CHECK_LIMIT_SECONDS ?? 300);
const logs = path.join(root, "test-results/check");
const bin = (name) => path.join(root, "node_modules/.bin", name);
const lines = (text) => text.split("\n").filter(Boolean);

/** Files whose change can alter any test, not only the ones that import them. */
const EVERY_TEST =
  /^(vitest\.config\.ts|pnpm-lock\.yaml|tools\/test-setup\/|packages\/core\/(drizzle\/|src\/testing\/))/;
/** Source files that tests read from disk through a helper. */
const READS_DISK = "readFileSync|readFile\\(|readdir|globSync|route-manifest";

runMain(async () => {
  mkdirSync(logs, { recursive: true });
  const dirty = lines(await sh("git", ["status", "--porcelain"])).length > 0;
  // The very first commit has nothing before it: then every file counts as changed.
  const first =
    !baseArg && !dirty && lines(await sh("git", ["rev-list", "--max-count=2", "HEAD"])).length < 2;
  const base = first
    ? await sh("git", ["hash-object", "-t", "tree", "/dev/null"])
    : await sh("git", ["merge-base", "HEAD", baseArg ?? (dirty ? "HEAD" : "HEAD~1")]);
  const changed = [
    ...new Set([
      ...lines(await sh("git", ["diff", "--name-only", "--no-renames", base])),
      ...lines(await sh("git", ["ls-files", "--others", "--exclude-standard"])),
    ]),
  ].filter((f) => !f.startsWith(".claude/"));
  if (!all && changed.length === 0) {
    console.log("check: nothing changed");
    return 0;
  }
  const present = changed.filter((f) => existsSync(path.join(root, f)));
  const code = present.filter((f) => /\.(ts|tsx|js|mjs|cjs)$/.test(f));
  const every = changed.some((f) => EVERY_TEST.test(f));
  console.log(
    all ? "check: the whole repository" : `check: ${changed.length} changed files since ${base.slice(0, 7)}`,
  );

  const results = [];
  const skipped = [];
  const run = async (name, command, commandArgs, options = {}) => {
    const log = path.join(logs, `${name}.log`);
    const from = Date.now();
    const exit = await start(command, commandArgs, { ...options, log }).done;
    const seconds = Math.round((Date.now() - from) / 1000);
    const count = tail(log, 12).match(/Tests\s+(.+)/)?.[1] ?? "";
    console.log(
      `${exit === 0 ? "PASS" : "FAIL"} ${name.padEnd(12)} ${String(seconds).padStart(3)}s  ${count}`,
    );
    results.push({ name, exit, log });
  };

  const cache = "node_modules/.cache";
  const eslint = [
    "--cache",
    "--cache-strategy",
    "content",
    "--cache-location",
    `${cache}/eslint/`,
    "--no-warn-ignored",
  ];
  const prettier = [
    "--check",
    "--log-level",
    "warn",
    "--ignore-unknown",
    "--cache",
    "--cache-strategy",
    "content",
  ];
  const lintAll = all || changed.includes("eslint.config.js");
  const vitest = (project, workers, ...rest) => [
    "run",
    ...project.flatMap((p) => ["--project", p]),
    `--maxWorkers=${workers}`,
    "--passWithNoTests",
    ...rest,
  ];
  const related = every ? [] : ["--changed", base];

  const jobs = [
    run("types", "pnpm", ["-s", "typecheck"]),
    run("texts", "node", ["tools/text-check.mjs"]),
    // Prettier refuses a link that is named to it.
    run("format", bin("prettier"), [
      ...prettier,
      ...(all ? ["."] : present.filter((f) => !lstatSync(path.join(root, f)).isSymbolicLink())),
    ]),
  ];
  if (lintAll || code.length) jobs.push(run("lint", bin("eslint"), [...eslint, ...(lintAll ? ["."] : code)]));
  if (all) jobs.push(run("unit", bin("vitest"), vitest(["unit"], 4)));
  else {
    jobs.push(run("unit", bin("vitest"), vitest(["unit", "contract"], 4, ...related)));
    if (!every) {
      const readers = lines(
        await sh("git", ["grep", "-lE", "--untracked", READS_DISK, "--", "*.test.ts", "*.test.tsx"]).catch(
          () => "",
        ),
      ).filter((f) => !/\.(int|contract)\.test\./.test(f));
      jobs.push(run("disk-tests", bin("vitest"), vitest(["unit"], 2, ...readers)));
    }
    jobs.push(integration());
  }
  await Promise.all(jobs);

  async function integration() {
    const listed = await sh(bin("vitest"), [
      "list",
      "--filesOnly",
      "--project",
      "integration",
      ...related,
    ]).catch(() => "unknown");
    if (!listed) {
      console.log("PASS integration   0s  no integration test uses these files");
      return;
    }
    if (every && !args.includes("--every-int")) {
      console.log("SKIP integration       this change can affect every file: pnpm check --every-int");
      skipped.push("integration");
      return;
    }
    const config = await composeConfig();
    const [pg, s3, mail] = await Promise.all([
      service(config, "postgres", [5432]),
      service(config, "s3", [9000]),
      service(config, "mailpit", [1025, 8025]),
    ]);
    const env = {
      ...config.services.test.environment,
      DATABASE_URL: `postgres://studio:studio@127.0.0.1:${pg[5432]}/studio`,
      S3_ENDPOINT: `http://127.0.0.1:${s3[9000]}`,
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(mail[1025]),
      MAILPIT_URL: `http://127.0.0.1:${mail[8025]}`,
      ...pgTools(),
    };
    await run("integration", bin("vitest"), vitest(["integration"], 4, ...related), { env });
  }

  const failed = results.filter((r) => r.exit !== 0);
  for (const r of failed) console.log(`\n--- ${r.name} (${path.relative(root, r.log)})\n${tail(r.log, 40)}`);
  const notRun = skipped.length ? `, NOT RUN: ${skipped.join(", ")}` : "";
  console.log(
    failed.length ? `\ncheck: ${failed.map((r) => r.name).join(", ")} failed` : `check: passed${notRun}`,
  );
  return failed.length ? 1 : 0;
}, LIMIT);
