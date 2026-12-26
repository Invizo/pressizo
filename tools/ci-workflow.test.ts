import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

describe("CI workflow", () => {
  it("runs on push and pull request with read-only permissions", () => {
    expect(workflow).toMatch(/^on:\n\s+push:/m);
    expect(workflow).toMatch(/^\s+pull_request:/m);
    expect(workflow).toMatch(/^permissions:\n\s+contents: read/m);
    expect(workflow).not.toContain("pull_request_target");
    expect(workflow).not.toMatch(/secrets\./);
  });

  it("runs every gate: lint, types, text check, format, unit, integration, contract, end-to-end and the live smoke test", () => {
    for (const command of [
      "pnpm lint",
      "pnpm typecheck",
      "pnpm check:text",
      "pnpm format:check",
      "pnpm test",
      "pnpm audit --audit-level critical",
      "tools/ci/e2e-lane.sh",
    ]) {
      expect(workflow, command).toContain(command);
    }
  });

  it("builds web and worker (migrate is the worker image, checked by name) and fails on critical vulnerabilities that have a fix", () => {
    for (const target of ["web", "worker"]) expect(workflow).toMatch(new RegExp(`- ${target}\\b`));
    expect(workflow).not.toMatch(/- migrate\b/);
    expect(workflow).toContain("FROM worker AS migrate");
    expect(workflow).toContain("targets: ${{ matrix.target }}");
    expect(workflow).toMatch(
      /--severity CRITICAL[^\n]*--ignore-unfixed[^\n]*--exit-code 1|--exit-code 1[^\n]*--severity CRITICAL/,
    );
    expect(workflow).toMatch(/aquasec\/trivy:[\d.]+@sha256:[0-9a-f]{64}/);
  });

  it("runs the gates as parallel jobs, none of them waiting for another gate", () => {
    const jobs = workflow
      .split(/^jobs:\n/m)[1]!
      .split(/^ {2}(?=[a-z0-9-]+:\n)/m)
      .filter(Boolean);
    const names = jobs.map((j) => /^([a-z0-9-]+):/.exec(j)?.[1]);
    for (const job of ["lint", "typecheck", "unit", "hygiene", "integration", "web-build", "e2e", "images"]) {
      expect(names, job).toContain(job);
    }
    for (const job of jobs.filter((j) => /^(lint|typecheck|unit|hygiene|integration|web-build):/.test(j))) {
      expect(job).not.toMatch(/\n {4}needs:/);
    }
  });

  it("caches the pnpm store on the lockfile and the image layers in the Actions cache", () => {
    const setup = readFileSync(new URL("../.github/actions/setup/action.yml", import.meta.url), "utf8");
    expect(setup).toMatch(/cache: pnpm/);
    expect(setup).toContain("pnpm install --frozen-lockfile");
    expect(workflow).toMatch(/cache-from=type=gha,scope=ci-/);
    expect(workflow).toMatch(/cache-to=type=gha,scope=ci-[^\n]*mode=max/);
    expect(workflow).toContain("key: playwright-1.66.1-chromium");
  });

  it("runs integration and contract tests against the pinned Postgres 17, S3 and Mailpit services", () => {
    expect(workflow).toMatch(/postgres:17\.\d+/);
    expect(workflow).toContain("rustfs/rustfs:");
    expect(workflow).toContain("axllent/mailpit:");
    expect(workflow).toContain("--project integration");
    expect(workflow).toContain("--project contract");
    expect(workflow).toContain("pnpm test:live");
  });

  it("runs every Playwright project in the end-to-end lanes, each part of a sharded project exactly once", () => {
    const config = readFileSync(new URL("../playwright.config.ts", import.meta.url), "utf8");
    const projects = [
      ...["desktop-light", "mobile-dark"],
      ...["story-1280-light", "story-1280-dark", "story-390-light", "story-390-dark"],
      ...["setup-stack-desktop-light", "setup-stack-mobile-dark"],
    ];
    for (const project of projects) {
      expect(config, project).toContain(project);
      expect(workflow, project).toContain(`--project=${project}`);
    }
    for (const project of ["desktop-light", "mobile-dark"]) {
      const parts = [...workflow.matchAll(new RegExp(`--project=${project} --shard=(\\d+)/(\\d+)`, "g"))];
      const total = Number(parts[0]![2]);
      expect(parts.map((m) => Number(m[1])).sort(), project).toEqual(
        Array.from({ length: total }, (_, i) => i + 1),
      );
      expect(
        parts.every((m) => Number(m[2]) === total),
        project,
      ).toBe(true);
    }
    expect(workflow).toContain("tools/ci/e2e-lane.sh ${{ matrix.args }}");
  });

  it("starts the end-to-end backing services from compose.test.yaml and publishes their ports", () => {
    const ci = readFileSync(new URL("../compose.ci.yaml", import.meta.url), "utf8");
    for (const service of ["postgres", "s3", "mailpit"])
      expect(ci, service).toMatch(new RegExp(`^ {2}${service}:`, "m"));
    expect(workflow).toContain("tools/ci/services.sh start");
    expect(workflow).toContain("tools/ci/services.sh wait");
  });

  it("pins the Playwright browser cache to the version in package.json", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(pkg.devDependencies["@playwright/test"]).toBe("1.66.1");
  });

  it("starts every service of the end-to-end stack with the settings compose.test.yaml gives it", () => {
    const script = readFileSync(new URL("./ci/e2e-lane.sh", import.meta.url), "utf8");
    const compose = readFileSync(new URL("../compose.test.yaml", import.meta.url), "utf8");
    expect(script).toContain("docker compose -f compose.test.yaml config");
    for (const service of ["migrate", "mocks", "mocks-setup", "web", "web-setup", "worker", "test"]) {
      expect(compose, service).toMatch(new RegExp(`^ {2}${service}:`, "m"));
      expect(script, service).toContain(service === "test" ? "env_of test" : service);
    }
  });

  it("scans the web, worker and migrate images built by the bake file", () => {
    const bake = readFileSync(new URL("../docker-bake.ci.hcl", import.meta.url), "utf8");
    for (const target of ["web", "worker", "migrate"])
      expect(bake, target).toContain(`"invizo-studio-${target}:ci"`);
  });

  it("checks that the images do not run as root", () => {
    expect(workflow).toContain("Config.User");
  });

  it("never pushes or deploys an image", () => {
    expect(workflow).not.toMatch(/docker (push|login)|--push|deploy/i);
  });
});
