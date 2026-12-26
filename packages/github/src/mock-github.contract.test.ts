/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeAppJwt, startMockServer } from "../../../tools/mock-servers/src/testing";

// The shape of the save flow the Studio's GitHub client (task 11) must follow:
// installation token, read head, one tree with every file, one commit, move the ref without force.
let mock: Awaited<ReturnType<typeof startMockServer>>;
beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
});
afterAll(() => mock.close());

describe("mock GitHub follows the save flow", () => {
  it("commits a post and an image as one commit, then reports a conflict for a stale editor", async () => {
    const api = `${mock.url}/github`;
    const tokenRes = await fetch(`${api}/app/installations/1001/access_tokens`, {
      method: "POST",
      headers: { authorization: `Bearer ${fakeAppJwt()}` },
    });
    const { token } = (await tokenRes.json()) as { token: string };
    const call = async (method: string, path: string, payload?: unknown) => {
      const r = await fetch(`${api}/repos/example-org/example-store${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      return { status: r.status, json: (await r.json()) as Record<string, any> };
    };
    const head = (await call("GET", "/git/ref/heads/main")).json.object.sha as string;
    const baseTree = (await call("GET", `/git/commits/${head}`)).json.tree.sha as string;
    const save = async (parent: string, name: string) => {
      const blob = await call("POST", "/git/blobs", {
        content: Buffer.from(name).toString("base64"),
        encoding: "base64",
      });
      const tree = await call("POST", "/git/trees", {
        base_tree: baseTree,
        tree: [
          {
            path: `src/content/blog/gridora/${name}.md`,
            mode: "100644",
            type: "blob",
            content: `---\ntitle: ${name}\n---\n`,
          },
          { path: `public/blog/gridora/${name}.jpg`, mode: "100644", type: "blob", sha: blob.json.sha },
        ],
      });
      const commit = await call("POST", "/git/commits", {
        message: `Add ${name}\n\nCo-authored-by: Writer <writer@example.com>`,
        tree: tree.json.sha,
        parents: [parent],
      });
      return {
        commit: commit.json.sha as string,
        update: await call("PATCH", "/git/refs/heads/main", { sha: commit.json.sha, force: false }),
      };
    };
    const first = await save(head, "first");
    expect(first.update.status).toBe(200);
    const stale = await save(head, "second");
    expect(stale.update.status).toBe(422);
    expect((await call("GET", "/git/ref/heads/main")).json.object.sha).toBe(first.commit);
    expect((await call("GET", "/contents/src/content/blog/gridora/second.md")).status).toBe(404);
  });
});
