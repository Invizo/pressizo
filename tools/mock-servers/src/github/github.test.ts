import { createHash, createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fakeAppJwt, startMockServer, startReceiver } from "../testing";
import { resetAll } from "../state";

let mock: Awaited<ReturnType<typeof startMockServer>>;
let base: string;
const OWNER = "example-org";
const REPO = "example-store";
const repo = (p: string) => `${base}/github/repos/${OWNER}/${REPO}${p}`;

beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
  base = mock.url;
});
afterAll(() => mock.close());
beforeEach(() => resetAll());

async function token(): Promise<string> {
  const res = await fetch(`${base}/github/app/installations/1001/access_tokens`, {
    method: "POST",
    headers: { authorization: `Bearer ${fakeAppJwt()}`, accept: "application/vnd.github+json" },
  });
  return ((await res.json()) as { token: string }).token;
}

async function api(method: string, path: string, tok: string, payload?: unknown) {
  const res = await fetch(repo(path), {
    method,
    headers: {
      authorization: `Bearer ${tok}`,
      "content-type": "application/json",
      "x-github-api-version": "2026-03-10",
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, headers: res.headers };
}

describe("installation tokens", () => {
  it("issues a one hour token with the documented fields", async () => {
    const res = await fetch(`${base}/github/app/installations/1001/access_tokens`, {
      method: "POST",
      headers: { authorization: `Bearer ${fakeAppJwt()}` },
    });
    expect(res.status).toBe(201);
    const json = (await res.json()) as Record<string, any>;
    expect(Object.keys(json).sort()).toEqual([
      "expires_at",
      "permissions",
      "repositories",
      "repository_selection",
      "token",
    ]);
    expect(json.token).toMatch(/^ghs_/);
    const ttl = Date.parse(json.expires_at) - Date.now();
    expect(ttl).toBeGreaterThan(59 * 60_000);
    expect(ttl).toBeLessThanOrEqual(60 * 60_000);
    expect(json.permissions).toMatchObject({ contents: "write" });
    expect(json.repositories[0].full_name).toBe(`${OWNER}/${REPO}`);
  });

  it("refuses a missing or expired app JWT with 401 and an unknown installation with 404", async () => {
    const none = await fetch(`${base}/github/app/installations/1001/access_tokens`, { method: "POST" });
    expect(none.status).toBe(401);
    expect(((await none.json()) as any).message).toBeTruthy();
    const old = fakeAppJwt("12345", Math.floor(Date.now() / 1000) - 3600);
    const expired = await fetch(`${base}/github/app/installations/1001/access_tokens`, {
      method: "POST",
      headers: { authorization: `Bearer ${old}` },
    });
    expect(expired.status).toBe(401);
    const missing = await fetch(`${base}/github/app/installations/999/access_tokens`, {
      method: "POST",
      headers: { authorization: `Bearer ${fakeAppJwt()}` },
    });
    expect(missing.status).toBe(404);
  });

  it("rejects API calls without a valid installation token", async () => {
    const res = await fetch(repo("/git/ref/heads/main"), { headers: { authorization: "Bearer nope" } });
    expect(res.status).toBe(401);
    expect(((await res.json()) as any).message).toBe("Bad credentials");
  });
});

describe("refs, trees, blobs", () => {
  it("reads the branch ref", async () => {
    const t = await token();
    const r = await api("GET", "/git/ref/heads/main", t);
    expect(r.status).toBe(200);
    expect(r.json.ref).toBe("refs/heads/main");
    expect(r.json.object.type).toBe("commit");
    expect(r.json.object.sha).toMatch(/^[0-9a-f]{40}$/);
    expect((await api("GET", "/git/ref/heads/nope", t)).status).toBe(404);
  });

  it("is seeded like the site: registry, app configs with names, blog folders", async () => {
    const t = await token();
    const head = (await api("GET", "/git/ref/heads/main", t)).json.object.sha;
    const commit = (await api("GET", `/git/commits/${head}`, t)).json;
    const tree = (await api("GET", `/git/trees/${commit.tree.sha}?recursive=1`, t)).json;
    expect(tree.truncated).toBe(false);
    const paths = tree.tree.map((e: any) => e.path);
    expect(paths).toContain("src/apps/registry.ts");
    expect(paths).toContain("src/content/blog/gridora/.gitkeep");
    expect(paths).toContain("src/apps/odoosync/config.ts");
    const entry = tree.tree.find((e: any) => e.path === "src/apps/registry.ts");
    expect(entry).toMatchObject({ mode: "100644", type: "blob" });
    expect(entry.size).toBeGreaterThan(0);
    const blob = (await api("GET", `/git/blobs/${entry.sha}`, t)).json;
    expect(blob.encoding).toBe("base64");
    const text = Buffer.from(blob.content, "base64").toString("utf8");
    expect(text).toContain('import { config as gridora } from "./gridora/config";');
    expect(blob.size).toBe(Buffer.byteLength(text));
    const cfg = (await api("GET", "/contents/src/apps/gridora/config.ts?ref=main", t)).json;
    expect(Buffer.from(cfg.content, "base64").toString()).toContain('name: "Gridora"');
  });

  it("creates blobs (utf-8 and base64) and returns real git ids", async () => {
    const t = await token();
    const a = await api("POST", "/git/blobs", t, { content: "hello\n", encoding: "utf-8" });
    expect(a.status).toBe(201);
    // git hash-object of "hello\n"
    expect(a.json.sha).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
    expect(a.json.url).toContain(`/git/blobs/${a.json.sha}`);
    const b = await api("POST", "/git/blobs", t, {
      content: Buffer.from("hello\n").toString("base64"),
      encoding: "base64",
    });
    expect(b.json.sha).toBe(a.json.sha);
    expect((await api("POST", "/git/blobs", t, {})).status).toBe(422);
    expect((await api("GET", `/git/blobs/${"0".repeat(40)}`, t)).status).toBe(404);
  });
});

describe("saving a post: blob, tree, commit, ref", () => {
  async function head(t: string) {
    const sha = (await api("GET", "/git/ref/heads/main", t)).json.object.sha as string;
    const commit = (await api("GET", `/git/commits/${sha}`, t)).json;
    return { sha, tree: commit.tree.sha as string };
  }

  it("writes two files in one commit and fast-forwards the branch", async () => {
    const t = await token();
    const h = await head(t);
    const image = await api("POST", "/git/blobs", t, {
      content: Buffer.from([1, 2, 3, 255]).toString("base64"),
      encoding: "base64",
    });
    const tree = await api("POST", "/git/trees", t, {
      base_tree: h.tree,
      tree: [
        {
          path: "src/content/blog/gridora/sync-stock-levels.md",
          mode: "100644",
          type: "blob",
          content: "---\ntitle: Sync stock levels\n---\nBody\n",
        },
        { path: "public/blog/gridora/cover.jpg", mode: "100644", type: "blob", sha: image.json.sha },
      ],
    });
    expect(tree.status).toBe(201);
    expect(tree.json.tree.map((e: any) => e.path)).toContain("src/content/blog/gridora/sync-stock-levels.md");
    const commit = await api("POST", "/git/commits", t, {
      message: "Add post: Sync stock levels\n\nCo-authored-by: Writer <writer@example.com>",
      tree: tree.json.sha,
      parents: [h.sha],
      author: { name: "Pressizo", email: "studio@example.com", date: "2026-01-02T03:04:05Z" },
    });
    expect(commit.status).toBe(201);
    expect(commit.json).toMatchObject({
      parents: [{ sha: h.sha }],
      tree: { sha: tree.json.sha },
      author: { name: "Pressizo" },
    });
    expect(commit.json.committer.name).toBe("Pressizo");
    expect(commit.json.verification).toMatchObject({ verified: false });
    const moved = await api("PATCH", "/git/refs/heads/main", t, { sha: commit.json.sha, force: false });
    expect(moved.status).toBe(200);
    expect(moved.json.object.sha).toBe(commit.json.sha);
    expect((await api("GET", "/git/ref/heads/main", t)).json.object.sha).toBe(commit.json.sha);
    // contents read
    const file = await api("GET", "/contents/src/content/blog/gridora/sync-stock-levels.md?ref=main", t);
    expect(file.json).toMatchObject({ type: "file", name: "sync-stock-levels.md", encoding: "base64" });
    expect(Buffer.from(file.json.content, "base64").toString()).toContain("Sync stock levels");
    // untouched files survive (base_tree)
    expect((await api("GET", "/contents/src/apps/registry.ts", t)).status).toBe(200);
  });

  it("answers 422 and leaves the branch alone when the ref moved since the editor read it", async () => {
    const t = await token();
    const h = await head(t);
    const mk = async (parent: string, name: string) => {
      const tree = await api("POST", "/git/trees", t, {
        base_tree: h.tree,
        tree: [{ path: name, mode: "100644", type: "blob", content: name }],
      });
      return (await api("POST", "/git/commits", t, { message: name, tree: tree.json.sha, parents: [parent] }))
        .json.sha as string;
    };
    const first = await mk(h.sha, "a.txt");
    expect((await api("PATCH", "/git/refs/heads/main", t, { sha: first, force: false })).status).toBe(200);
    const second = await mk(h.sha, "b.txt"); // built on the old head: not a fast forward now
    const lost = await api("PATCH", "/git/refs/heads/main", t, { sha: second, force: false });
    expect(lost.status).toBe(422);
    expect(lost.json.message).toBe("Update is not a fast forward");
    expect((await api("GET", "/git/ref/heads/main", t)).json.object.sha).toBe(first);
    const forced = await api("PATCH", "/git/refs/heads/main", t, { sha: second, force: true });
    expect(forced.status).toBe(200);
  });

  it("rejects bad input with 422 and unknown objects with 422/404", async () => {
    const t = await token();
    const h = await head(t);
    expect(
      (
        await api("POST", "/git/trees", t, {
          tree: [{ path: "x", mode: "100644", type: "blob", sha: "1".repeat(40) }],
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await api("POST", "/git/trees", t, {
          base_tree: h.tree,
          tree: [{ path: "x", mode: "100644", type: "blob", sha: "1".repeat(40), content: "x" }],
        })
      ).status,
    ).toBe(422);
    expect(
      (await api("POST", "/git/commits", t, { message: "m", tree: "2".repeat(40), parents: [] })).status,
    ).toBe(422);
    expect((await api("PATCH", "/git/refs/heads/main", t, { sha: "3".repeat(40) })).status).toBe(422);
  });
});

describe("contents read", () => {
  it("returns a directory as an array, a file with wrapped base64, and 404", async () => {
    const t = await token();
    const dir = await api("GET", "/contents/src/content/blog?ref=main", t);
    expect(Array.isArray(dir.json)).toBe(true);
    expect(dir.json.map((e: any) => e.name).sort()).toEqual([
      "fraudguard",
      "gridora",
      "invizoai",
      "odoosync",
    ]);
    expect(dir.json[0]).toMatchObject({ type: "dir" });
    const file = await api("GET", "/contents/src/apps/registry.ts", t);
    expect(file.json.content.includes("\n")).toBe(true);
    expect(file.json).toHaveProperty("download_url");
    expect(file.json._links.self).toContain("/contents/src/apps/registry.ts");
    expect((await api("GET", "/contents/no/such/file.md", t)).status).toBe(404);
    expect((await api("GET", "/contents/src/apps/registry.ts?ref=nobranch", t)).status).toBe(404);
  });
});

describe("webhooks", () => {
  it("sends a push signed with the webhook secret", async () => {
    const rcv = await startReceiver();
    try {
      const sent = await fetch(`${base}/control/github/push`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          url: rcv.url,
          secret: "test-webhook-secret",
          files: { "src/content/blog/gridora/hello.md": "---\ntitle: Hello\n---\n" },
          message: "Edit on GitHub",
        }),
      });
      expect(sent.status).toBe(200);
      const info = (await sent.json()) as any;
      expect(info.delivery.status).toBe(200);
      expect(rcv.received).toHaveLength(1);
      const { headers, body } = rcv.received[0]!;
      expect(headers["x-github-event"]).toBe("push");
      expect(headers["x-github-delivery"]).toMatch(/^[0-9a-f-]{36}$/);
      expect(headers["content-type"]).toBe("application/json");
      const expected = "sha256=" + createHmac("sha256", "test-webhook-secret").update(body).digest("hex");
      expect(headers["x-hub-signature-256"]).toBe(expected);
      const payload = JSON.parse(body);
      expect(payload.ref).toBe("refs/heads/main");
      expect(payload.after).toBe(info.commit);
      expect(payload.before).toMatch(/^[0-9a-f]{40}$/);
      expect(payload.repository.full_name).toBe(`${OWNER}/${REPO}`);
      expect(payload.installation.id).toBe(1001);
      expect(payload.commits[0]).toMatchObject({
        added: ["src/content/blog/gridora/hello.md"],
        removed: [],
        modified: [],
      });
      // the file is really on the branch now
      const t = await token();
      const f = await api("GET", "/contents/src/content/blog/gridora/hello.md", t);
      expect(f.status).toBe(200);
    } finally {
      await rcv.close();
    }
  });

  it("sends an installation deleted event and then refuses new tokens", async () => {
    const rcv = await startReceiver();
    try {
      const res = await fetch(`${base}/control/github/uninstall`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: rcv.url, secret: "s" }),
      });
      expect(res.status).toBe(200);
      expect(rcv.received[0]!.headers["x-github-event"]).toBe("installation");
      const payload = JSON.parse(rcv.received[0]!.body);
      expect(payload).toMatchObject({ action: "deleted", installation: { id: 1001 } });
      const again = await fetch(`${base}/github/app/installations/1001/access_tokens`, {
        method: "POST",
        headers: { authorization: `Bearer ${fakeAppJwt()}` },
      });
      expect(again.status).toBe(404);
    } finally {
      await rcv.close();
    }
  });

  it("delivers a push when the Studio itself moves the ref, if a webhook target is configured", async () => {
    const rcv = await startReceiver();
    try {
      await fetch(`${base}/control/github/webhook-config`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: rcv.url, secret: "abc" }),
      });
      const t = await token();
      const sha = (await api("GET", "/git/ref/heads/main", t)).json.object.sha;
      const tree = (await api("GET", `/git/commits/${sha}`, t)).json.tree.sha;
      const nt = await api("POST", "/git/trees", t, {
        base_tree: tree,
        tree: [{ path: "z.txt", mode: "100644", type: "blob", content: "z" }],
      });
      const c = await api("POST", "/git/commits", t, { message: "z", tree: nt.json.sha, parents: [sha] });
      await api("PATCH", "/git/refs/heads/main", t, { sha: c.json.sha });
      await new Promise((r) => setTimeout(r, 100));
      expect(rcv.received.map((r) => r.headers["x-github-event"])).toEqual(["push"]);
    } finally {
      await rcv.close();
    }
  });
});

describe("lists the Studio needs to connect and import", () => {
  it("lists the installation's repositories and the repository's branches", async () => {
    const t = await token();
    const res = await fetch(`${base}/github/installation/repositories`, {
      headers: { authorization: `Bearer ${t}` },
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.total_count).toBe(1);
    expect(json.repositories[0]).toMatchObject({
      full_name: "example-org/example-store",
      default_branch: "main",
    });
    const branches = await api("GET", "/branches", t);
    expect(branches.json.map((b: any) => b.name)).toEqual(["main"]);
    expect(branches.json[0].commit.sha).toMatch(/^[0-9a-f]{40}$/);
    const noAuth = await fetch(`${base}/github/installation/repositories`);
    expect(noAuth.status).toBe(401);
  });

  it("lists commit history newest first, limited to a path", async () => {
    const t = await token();
    const { externalCommit } = await import("./github");
    await externalCommit({ files: { "src/content/blog/gridora/a.md": "one" }, message: "Add a" });
    await externalCommit({ files: { "README.md": "changed" }, message: "Touch readme" });
    await externalCommit({ files: { "src/content/blog/gridora/a.md": "two" }, message: "Edit a" });
    const all = await api("GET", "/commits?sha=main", t);
    expect(all.json.map((c: any) => c.commit.message)).toEqual([
      "Edit a",
      "Touch readme",
      "Add a",
      "Initial commit",
    ]);
    const forPath = await api("GET", "/commits?sha=main&path=src/content/blog/gridora/a.md", t);
    expect(forPath.json.map((c: any) => c.commit.message)).toEqual(["Edit a", "Add a"]);
    expect(forPath.json[0]).toMatchObject({
      commit: { author: { name: "Mock Editor", email: "editor@example.com" } },
    });
    const limited = await api("GET", "/commits?sha=main&per_page=1", t);
    expect(limited.json).toHaveLength(1);
  });

  it("serves an install page that sends the browser back to the Studio's setup URL", async () => {
    const res = await fetch(`${base}/github-web/apps/studio-app/installations/new?state=abc`, {
      redirect: "manual",
    });
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("installation_id")).toBe("1001");
    expect(loc.searchParams.get("setup_action")).toBe("install");
    expect(loc.searchParams.get("state")).toBe("abc");
  });
});

describe("app manifest flow", () => {
  const manifest = {
    name: "Pressizo",
    url: "https://studio.example.com",
    hook_attributes: { url: "https://studio.example.com/api/github/webhook", active: true },
    redirect_url: "https://studio.example.com/api/github/app/callback",
    public: false,
    default_permissions: { contents: "write" },
    default_events: ["push"],
  };

  async function submit(state?: string, path = "/github-web/settings/apps/new") {
    const url = new URL(`${base}${path}`);
    if (state) url.searchParams.set("state", state);
    const res = await fetch(url, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ manifest: JSON.stringify(manifest) }).toString(),
    });
    const location = res.headers.get("location");
    return { res, back: location ? new URL(location) : null };
  }
  const convert = (code: string) =>
    fetch(`${base}/github/app-manifests/${code}/conversions`, { method: "POST" });

  it("redirects to the manifest's redirect_url with a code and the same state", async () => {
    const { res, back } = await submit("abc");
    expect(res.status).toBe(302);
    expect(back!.origin + back!.pathname).toBe(manifest.redirect_url);
    expect(back!.searchParams.get("state")).toBe("abc");
    expect(back!.searchParams.get("code")).toMatch(/\S{10,}/);
  });

  it("also takes the organization address", async () => {
    const { res } = await submit("s", "/github-web/organizations/example-org/settings/apps/new");
    expect(res.status).toBe(302);
  });

  it("refuses a webhook address on localhost, active or not, as GitHub does", async () => {
    for (const active of [true, false]) {
      const res = await fetch(`${base}/github-web/settings/apps/new`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          manifest: JSON.stringify({
            ...manifest,
            hook_attributes: { url: "http://localhost:3000/api/github/webhook", active },
          }),
        }).toString(),
      });
      expect(res.status).toBe(422);
      expect(await res.text()).toContain("isn't reachable over the public Internet");
    }
  });

  it("refuses a manifest that is missing or not JSON", async () => {
    const res = await fetch(`${base}/github-web/settings/apps/new`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "manifest=not-json",
    });
    expect(res.status).toBe(400);
  });

  it("converts a code once into the App's credentials", async () => {
    const { back } = await submit("s");
    const res = await convert(back!.searchParams.get("code")!);
    expect(res.status).toBe(201);
    const app = (await res.json()) as Record<string, any>;
    expect(app.id).toBe(12345);
    expect(app.slug).toBe("pressizo");
    expect(app.webhook_secret).toMatch(/\S{16,}/);
    expect(app.client_id).toBeTruthy();
    expect(app.client_secret).toBeTruthy();
    expect(app.pem).toContain("BEGIN RSA PRIVATE KEY");
    expect(app.default_events ?? app.events).toEqual(["push"]);
  });

  it("refuses a code that was already used", async () => {
    const { back } = await submit("s");
    const code = back!.searchParams.get("code")!;
    expect((await convert(code)).status).toBe(201);
    expect((await convert(code)).status).toBe(404);
  });

  it("refuses an unknown code", async () => {
    expect((await convert("nope")).status).toBe(404);
  });

  it("refuses a code after one hour", async () => {
    const { back } = await submit("s");
    const code = back!.searchParams.get("code")!;
    const control = await fetch(`${base}/control/github/manifest-codes/expire`, { method: "POST" });
    expect(control.status).toBe(200);
    expect((await convert(code)).status).toBe(404);
  });
});

describe("installations on several accounts and the user sign-in", () => {
  const post = (path: string, payload: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(payload),
    });
  const appGet = (id: number) =>
    fetch(`${base}/github/app/installations/${id}`, {
      headers: { authorization: `Bearer ${fakeAppJwt()}` },
    });
  const challenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");
  const REDIRECT = "http://studio.test/api/github/callback";

  async function code(verifier = "v".repeat(43), extra: Record<string, string> = {}) {
    const url = new URL(`${base}/github-web/login/oauth/authorize`);
    const params = {
      client_id: "client",
      redirect_uri: REDIRECT,
      state: "s",
      code_challenge: challenge(verifier),
      code_challenge_method: "S256",
      ...extra,
    };
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await fetch(url, { redirect: "manual" });
    return new URL(res.headers.get("location")!).searchParams;
  }
  const swap = async (payload: Record<string, unknown>) =>
    (await (
      await post("/github-web/login/oauth/access_token", {
        client_id: "client",
        client_secret: "secret",
        redirect_uri: REDIRECT,
        code_verifier: "v".repeat(43),
        ...payload,
      })
    ).json()) as { access_token?: string; error?: string };
  const mine = async (tok: string) => {
    const res = await fetch(`${base}/github/user/installations`, {
      headers: { authorization: `Bearer ${tok}` },
    });
    const json = (await res.json()) as { installations?: { id: number }[] };
    return { status: res.status, ids: json.installations?.map((i) => i.id) };
  };

  it("describes an installation to the App itself only", async () => {
    expect((await appGet(1001)).status).toBe(200);
    expect((await appGet(4)).status).toBe(404);
    expect((await fetch(`${base}/github/app/installations/1001`)).status).toBe(401);
    expect(await (await appGet(1001)).json()).toMatchObject({
      id: 1001,
      account: { login: OWNER, type: "Organization" },
      suspended_at: null,
    });
  });

  it("signs a person in and lists only the installations they can access", async () => {
    await post("/control/github/installations", { id: 2002, login: "example-user", type: "User" });
    await post("/control/github/installations", { id: 6666, login: "other", userAccess: false });
    const back = await code();
    expect(back.get("state")).toBe("s");
    const { access_token } = await swap({ code: back.get("code") });
    expect(access_token).toMatch(/^ghu_/);
    expect(await mine(access_token!)).toEqual({ status: 200, ids: [1001, 2002] });
    // An installation token is not a user token, and the other way round.
    expect((await mine(await token())).status).toBe(401);
    expect((await api("GET", "", access_token!)).status).toBe(401);
  });

  it("refuses a used code, another verifier, another redirect address and a cancelled sign-in", async () => {
    const used = (await code()).get("code");
    await swap({ code: used });
    expect((await swap({ code: used })).error).toBe("bad_verification_code");
    expect((await swap({ code: (await code("w".repeat(43))).get("code") })).error).toBe(
      "bad_verification_code",
    );
    const moved = await swap({ code: (await code()).get("code"), redirect_uri: "http://other.test/" });
    expect(moved.error).toBe("redirect_uri_mismatch");
    expect((await code(undefined, { mock_outcome: "denied" })).get("error")).toBe("access_denied");
  });

  it("ends a user token on request", async () => {
    const { access_token } = await swap({ code: (await code()).get("code") });
    const res = await fetch(`${base}/github/applications/client/token`, {
      method: "DELETE",
      headers: {
        authorization: `Basic ${Buffer.from("client:secret").toString("base64")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ access_token }),
    });
    expect(res.status).toBe(204);
    expect((await mine(access_token!)).status).toBe(401);
  });

  it("gives each installation only its own repositories", async () => {
    await post("/control/github/installations", { id: 2002, login: "example-user", repositories: ["notes"] });
    const res = await fetch(`${base}/github/app/installations/2002/access_tokens`, {
      method: "POST",
      headers: { authorization: `Bearer ${fakeAppJwt()}` },
    });
    const { token: other } = (await res.json()) as { token: string };
    expect((await api("GET", "", other)).status).toBe(404);
    const own = await fetch(`${base}/github/repos/example-user/notes`, {
      headers: { authorization: `Bearer ${other}` },
    });
    expect(((await own.json()) as { full_name: string }).full_name).toBe("example-user/notes");
  });

  it("suspends and unsuspends: tokens are refused meanwhile and both events are sent", async () => {
    const receiver = await startReceiver();
    try {
      const hook = { url: receiver.url, secret: "s" };
      const before = await token();
      await post("/control/github/suspend", hook);
      expect((await api("GET", "", before)).status).toBe(403);
      expect(((await (await appGet(1001)).json()) as { suspended_at: string }).suspended_at).toBeTruthy();
      await post("/control/github/suspend", { ...hook, suspended: false });
      expect((await api("GET", "", before)).status).toBe(200);
      const actions = receiver.received.map((r) => (JSON.parse(r.body) as { action: string }).action);
      expect(actions).toEqual(["suspend", "unsuspend"]);
    } finally {
      await receiver.close();
    }
  });
});
