import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("./ci/coolify-deploy.sh", import.meta.url));
const queued = { deployments: [{ message: "queued", resource_uuid: "app", deployment_uuid: "d1" }] };
let server: Server | undefined;
afterEach(() => server?.close());

async function coolify(status: number, body: unknown) {
  const calls: { method?: string; url?: string; authorization?: string }[] = [];
  server = createServer((req, res) => {
    calls.push({ method: req.method, url: req.url, authorization: req.headers.authorization });
    res.writeHead(status, { "content-type": "application/json", location: "/elsewhere" });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return { calls, webhook: `http://127.0.0.1:${port}/api/v1/deploy?uuid=app&force=false` };
}

const run = (env: Record<string, string>) =>
  new Promise<{ code: number; output: string }>((done) => {
    execFile(script, { env: { PATH: process.env.PATH!, ...env } }, (error, stdout, stderr) =>
      done({ code: error ? Number(error.code) : 0, output: stdout + stderr }),
    );
  });

describe("tools/ci/coolify-deploy.sh", () => {
  it("does nothing without a server, and refuses half a setup", async () => {
    expect(await run({})).toMatchObject({ code: 0 });
    expect(await run({ COOLIFY_WEBHOOK: "http://127.0.0.1:1/" })).toMatchObject({ code: 1 });
    expect(await run({ COOLIFY_TOKEN: "test-token" })).toMatchObject({ code: 1 });
  });

  it("asks for one deployment and shows neither value", async () => {
    const { calls, webhook } = await coolify(200, queued);
    const { code, output } = await run({ COOLIFY_WEBHOOK: webhook, COOLIFY_TOKEN: "test-token" });
    expect(code).toBe(0);
    expect(calls).toEqual([
      { method: "POST", url: "/api/v1/deploy?uuid=app&force=false", authorization: "Bearer test-token" },
    ]);
    expect(output).not.toContain("test-token");
    expect(output).not.toContain("127.0.0.1");
  });

  it.each([
    ["a wrong token", 401, { message: "Unauthenticated." }],
    ["a redirect", 302, queued],
    ["a refusal that answers 200", 200, { deployments: [{ message: "Unauthorized", resource_uuid: "app" }] }],
  ])("fails on %s", async (_, status, body) => {
    const { webhook } = await coolify(status, body);
    const { code, output } = await run({ COOLIFY_WEBHOOK: webhook, COOLIFY_TOKEN: "test-token" });
    expect(code).toBe(1);
    expect(output).toContain(`HTTP ${status}`);
  });
});

describe("the images workflow", () => {
  const workflow = readFileSync(new URL("../.github/workflows/image.yml", import.meta.url), "utf8");
  const deploy = workflow.split("\n  deploy:\n")[1]!;

  it("deploys a release only after its images are published", () => {
    expect(deploy).toContain("needs: images");
    expect(deploy).toContain("if: github.ref_type == 'tag'");
    expect(deploy).toContain("run: tools/ci/coolify-deploy.sh");
  });
});
