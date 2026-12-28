import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("./ci/retry.sh", import.meta.url));

/** Runs a command through the script. The command writes one line per try to a file. */
function retry(command: string, limit = "5") {
  const tries = path.join(mkdtempSync(path.join(tmpdir(), "ci-retry-")), "tries");
  writeFileSync(tries, "");
  const run = spawnSync(script, [limit, "bash", "-c", `echo try >> "$TRIES"; ${command}`], {
    encoding: "utf8",
    env: { ...process.env, TRIES: tries, RETRY_PAUSE: "0" },
  });
  return { status: run.status, tries: readFileSync(tries, "utf8").split("\n").length - 1 };
}

describe.skipIf(spawnSync("timeout", ["--version"]).error)("a registry that fails or hangs", () => {
  it("runs a command that works once", () => {
    expect(retry("true")).toEqual({ status: 0, tries: 1 });
  });

  it("tries again after a failure", () => {
    expect(retry('[[ "$(wc -l < "$TRIES")" -ge 2 ]]')).toEqual({ status: 0, tries: 2 });
  });

  it("stops a try that hangs and starts again", () => {
    expect(retry('[[ "$(wc -l < "$TRIES")" -ge 2 ]] || sleep 30', "1")).toEqual({ status: 0, tries: 2 });
  });

  it("fails after three tries", () => {
    expect(retry("exit 7")).toEqual({ status: 1, tries: 3 });
  });
});

describe("the workflows", () => {
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");

  it("push every image and fetch the service images with a time limit", () => {
    const pushes = read("../.github/workflows/image.yml").match(/^.*docker push.*$/gm)!;
    expect(pushes).toHaveLength(2);
    for (const push of pushes) expect(push).toContain("tools/ci/retry.sh 90 docker push");
    expect(read("./ci/services.sh")).toMatch(/retry\.sh 90 docker compose .* pull/);
  });
});
