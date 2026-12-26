import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { type Ctx, body, bearer, header, send } from "../http";
import { fail } from "../errors";
import { onReset } from "../state";
import { isLive, issueCode, issueToken, lookupToken, revokeToken, takeCode } from "../tokens";
import { type CommitObject, type TreeEntry, ObjectStore } from "./git";
import { APP_ID, BLOG_REPO, BRANCH, GUIDES_REPO, INSTALLATION_ID, OWNER, REPO, seedFiles } from "./seed";
import { type WebhookTarget, deliverWebhook } from "./webhook";

const SERVICE = "github";
/** User access tokens (ghu_) are their own kind: they never pass where an installation token is needed. */
const USER_SERVICE = "github-user";
const ZERO = "0".repeat(40);
const SHA = /^[0-9a-f]{40}$/;

interface Repo {
  name: string;
  store: ObjectStore;
  refs: Map<string, string>;
  webhook: WebhookTarget | null;
  repoId: number;
}

/**
 * One account that has the App. A repository with one of the seeded names has its own Git store; every other name, in
 * any installation, reads and writes the one of the example store.
 */
interface Installation {
  id: number;
  account: { login: string; id: number; type: "Organization" | "User" };
  repositories: string[];
  installed: boolean;
  suspendedAt: string | null;
  /** Whether the person who signs in to GitHub in the browser can see this installation. */
  userAccess: boolean;
}

const freshInstallations = () =>
  new Map<number, Installation>([
    [
      INSTALLATION_ID,
      {
        id: INSTALLATION_ID,
        account: { login: OWNER, id: 800001, type: "Organization" },
        repositories: [REPO],
        installed: true,
        suspendedAt: null,
        userAccess: true,
      },
    ],
  ]);

let repos = freshRepos();
/** The repository the current call is about. Every entry point chooses it first, and none waits before it is done. */
let repo = repos.get(REPO)!;
const choose = (name: string = REPO): Repo => (repo = repos.get(name) ?? repos.get(REPO)!);
let installations = freshInstallations();
/** The installation the install page creates next. */
let installTarget: number = INSTALLATION_ID;
/** Installations whose page was opened before: GitHub then shows their repositories and returns with "update". */
let configured = new Set<number>();
/** Client id to secret, for Apps made through the manifest flow. Any other client id is accepted with any secret. */
const clients = new Map<string, string>();

function freshRepos(): Map<string, Repo> {
  return new Map([REPO, BLOG_REPO, GUIDES_REPO].map((name, i) => [name, freshRepo(name, 900001 + i)]));
}

function freshRepo(name: string, repoId: number): Repo {
  const store = new ObjectStore();
  const files = new Map<string, TreeEntry>();
  for (const [path, content] of Object.entries(seedFiles(name))) {
    files.set(path, { path, mode: "100644", type: "blob", sha: store.addBlob(Buffer.from(content)) });
  }
  const tree = store.buildTree(files);
  const who = { name: "Mock Maintainer", email: "maintainer@example.com", date: "2026-01-01T00:00:00Z" };
  const commit = store.addCommit({
    tree,
    parents: [],
    message: "Initial commit",
    author: who,
    committer: who,
  });
  return {
    name,
    store,
    refs: new Map([[`refs/heads/${BRANCH}`, commit.sha]]),
    webhook: null,
    repoId,
  };
}

onReset(() => {
  repos = freshRepos();
  choose();
  installations = freshInstallations();
  installTarget = INSTALLATION_ID;
  configured = new Set();
  clients.clear();
  manifests.clear();
});

const MANIFEST_CODE_TTL_MS = 60 * 60 * 1000;
const manifests = new Map<string, { manifest: Record<string, any>; expiresAt: number }>();
let testKey: string | undefined;

/** One throwaway RSA key per process, in the PKCS#1 form GitHub returns. Never a real key. */
function generatedPem(): string {
  testKey ??= generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs1", format: "pem" })
    .toString();
  return testKey;
}

/** Control: makes every pending manifest code older than GitHub's one hour limit. */
export function expireManifestCodes(): number {
  let n = 0;
  for (const rec of manifests.values()) {
    rec.expiresAt = Date.now() - 1000;
    n += 1;
  }
  return n;
}

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "mock-app";

export function configureWebhook(target: WebhookTarget | null): void {
  for (const r of repos.values()) r.webhook = target;
}

/** A new branch that starts where the default branch stands. */
export function createBranch(name: string, repository?: string): void {
  choose(repository);
  repo.refs.set(`refs/heads/${name}`, currentHead(BRANCH, repository));
}

export function currentHead(branch = BRANCH, repository?: string): string {
  choose(repository);
  return repo.refs.get(`refs/heads/${branch}`)!;
}

/** Control: another account installs the App. The install page sends the browser back with this one from now on. */
export function addInstallation(input: {
  id: number;
  login: string;
  type?: "Organization" | "User";
  repositories?: string[];
  userAccess?: boolean;
}): void {
  installations.set(input.id, {
    id: input.id,
    account: { login: input.login, id: 800000 + input.id, type: input.type ?? "Organization" },
    repositories: input.repositories ?? [REPO],
    installed: true,
    suspendedAt: null,
    userAccess: input.userAccess ?? true,
  });
  installTarget = input.id;
  configured.delete(input.id);
}

const active = (id: number): Installation | undefined => {
  const found = installations.get(id);
  return found?.installed ? found : undefined;
};

function installationView(ctx: Ctx | null, i: Installation) {
  return {
    id: i.id,
    account: { ...i.account, html_url: `https://github.com/${i.account.login}` },
    app_id: APP_ID,
    app_slug: "studio-mock-app",
    target_id: i.account.id,
    target_type: i.account.type,
    permissions: permissionsFor(),
    events: ["push"],
    repository_selection: "selected",
    access_tokens_url: `${ctx ? base(ctx) : "http://mocks:4010/github"}/app/installations/${i.id}/access_tokens`,
    suspended_at: i.suspendedAt,
    suspended_by: null,
  };
}

const base = (ctx: Ctx) => `${ctx.origin}/github`;
const repoUrl = (ctx: Ctx) => `${base(ctx)}/repos/${OWNER}/${repo.name}`;

function repoObject(
  ctx: Ctx,
  owner = installations.get(INSTALLATION_ID)!.account,
  name = repo.name,
  order = 0,
) {
  return {
    id: (repos.get(name) ?? repo).repoId,
    node_id: "R_mock",
    name,
    full_name: `${owner.login}/${name}`,
    private: true,
    pushed_at: new Date(Date.UTC(2026, 10, 1) + Math.max(order, 0) * 3_600_000).toISOString(),
    owner: { ...owner, html_url: `https://github.com/${owner.login}` },
    html_url: `https://github.com/${owner.login}/${name}`,
    url: `${base(ctx)}/repos/${owner.login}/${name}`,
    default_branch: BRANCH,
  };
}

function permissionsFor(): Record<string, string> {
  return { contents: "write", metadata: "read" };
}

/** The installation behind the request's token. */
function requireToken(ctx: Ctx): Installation {
  const rec = lookupToken(SERVICE, bearer(ctx));
  const found = isLive(rec) ? active(Number(rec.subject)) : undefined;
  if (!found) return fail(SERVICE, 401, { message: "Bad credentials" });
  if (found.suspendedAt) return fail(SERVICE, 403, { message: "This installation has been suspended" });
  return found;
}

function checkAppJwt(ctx: Ctx): void {
  const raw = bearer(ctx);
  const parts = raw?.split(".");
  if (!parts || parts.length !== 3) fail(SERVICE, 401, { message: "A JSON web token could not be decoded" });
  let claims: { iss?: string | number; iat?: number; exp?: number };
  try {
    claims = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8"));
  } catch {
    return fail(SERVICE, 401, { message: "A JSON web token could not be decoded" });
  }
  const now = Math.floor(Date.now() / 1000);
  if (!claims.exp || claims.exp < now) {
    fail(SERVICE, 401, {
      message:
        "'Expiration time' claim ('exp') must be a numeric value representing the future time at which the assertion expires",
    });
  }
  if (claims.exp - now > 660)
    fail(SERVICE, 401, { message: "'Expiration time' claim ('exp') is too far in the future" });
  if (String(claims.iss) !== String(APP_ID))
    fail(SERVICE, 401, { message: "Issuer ('iss') claim does not match the app id" });
}

const wrap60 = (buf: Buffer) =>
  (buf
    .toString("base64")
    .match(/.{1,60}/g)
    ?.join("\n") ?? "") + (buf.length ? "\n" : "");

function commitView(ctx: Ctx, sha: string) {
  const c = repo.store.commits.get(sha)!;
  const url = `${repoUrl(ctx)}/git/commits/${sha}`;
  return {
    sha,
    node_id: `C_${sha.slice(0, 12)}`,
    url,
    html_url: `https://github.com/${OWNER}/${repo.name}/commit/${sha}`,
    author: c.author,
    committer: c.committer,
    tree: { sha: c.tree, url: `${repoUrl(ctx)}/git/trees/${c.tree}` },
    message: c.message,
    parents: c.parents.map((p) => ({
      sha: p,
      url: `${repoUrl(ctx)}/git/commits/${p}`,
      html_url: `https://github.com/${OWNER}/${repo.name}/commit/${p}`,
    })),
    verification: { verified: false, reason: "unsigned", signature: null, payload: null, verified_at: null },
  };
}

function refView(ctx: Ctx, ref: string) {
  const sha = repo.refs.get(ref)!;
  return {
    ref,
    node_id: `REF_${ref}`,
    url: `${repoUrl(ctx)}/git/${ref}`,
    object: { type: "commit", sha, url: `${repoUrl(ctx)}/git/commits/${sha}` },
  };
}

function treeView(ctx: Ctx, sha: string, recursive: boolean) {
  const entries = recursive ? repo.store.flatten(sha) : (repo.store.trees.get(sha) ?? []);
  return {
    sha,
    url: `${repoUrl(ctx)}/git/trees/${sha}`,
    truncated: false,
    tree: entries.map((e) => ({
      path: e.path,
      mode: e.mode,
      type: e.type,
      sha: e.sha,
      ...(e.type === "blob" ? { size: repo.store.blobs.get(e.sha)?.length ?? 0 } : {}),
      url: `${repoUrl(ctx)}/git/${e.type === "tree" ? "trees" : "blobs"}/${e.sha}`,
    })),
  };
}

/** A tree sha, commit sha or branch name, as GitHub accepts for trees and contents. */
function resolveTree(ref: string | undefined): string | undefined {
  const name = ref ?? BRANCH;
  const commitSha =
    repo.refs.get(`refs/heads/${name}`) ??
    repo.refs.get(`refs/tags/${name}`) ??
    (repo.store.commits.has(name) ? name : undefined);
  if (commitSha) return repo.store.commits.get(commitSha)!.tree;
  return repo.store.trees.has(name) ? name : undefined;
}

function pushPayload(ctx: Ctx | null, before: string, after: string, ref: string, forced = false) {
  const origin = ctx ? base(ctx) : "http://mocks:4010/github";
  const store = repo.store;
  const commit = store.commits.get(after)!;
  const prev =
    before !== ZERO && store.commits.get(before)
      ? store.files(store.commits.get(before)!.tree)
      : new Map<string, TreeEntry>();
  const next = store.files(commit.tree);
  const added = [...next.keys()].filter((p) => !prev.has(p));
  const removed = [...prev.keys()].filter((p) => !next.has(p));
  const modified = [...next.keys()].filter((p) => prev.has(p) && prev.get(p)!.sha !== next.get(p)!.sha);
  const view = {
    id: after,
    tree_id: commit.tree,
    distinct: true,
    message: commit.message,
    timestamp: commit.committer.date,
    url: `https://github.com/${OWNER}/${repo.name}/commit/${after}`,
    author: { name: commit.author.name, email: commit.author.email, username: "mock-user" },
    committer: { name: commit.committer.name, email: commit.committer.email, username: "mock-user" },
    added,
    removed,
    modified,
  };
  return {
    ref,
    before,
    after,
    created: before === ZERO,
    deleted: false,
    forced,
    base_ref: null,
    compare: `https://github.com/${OWNER}/${repo.name}/compare/${before.slice(0, 12)}...${after.slice(0, 12)}`,
    commits: [view],
    head_commit: view,
    repository: {
      ...repoObject(ctx ?? ({ origin: origin.replace(/\/github$/, "") } as Ctx)),
      pushed_at: Math.floor(Date.now() / 1000),
    },
    pusher: { name: commit.author.name, email: commit.author.email },
    sender: { login: "mock-user", id: 800002, type: "User" },
    installation: { id: INSTALLATION_ID, node_id: "I_mock" },
  };
}

function fireAndForgetPush(
  ctx: Ctx | null,
  before: string,
  after: string,
  ref: string,
  forced: boolean,
): void {
  if (repo.webhook) void deliverWebhook(repo.webhook, "push", pushPayload(ctx, before, after, ref, forced));
}

/** Another person commits on GitHub: files are written (null deletes) as one commit on the branch, then a push event goes out. */
export async function externalCommit(opts: {
  files: Record<string, string | null>;
  message?: string;
  branch?: string;
  author?: { name: string; email: string };
  webhook?: WebhookTarget | null;
  repository?: string;
}) {
  const { store } = choose(opts.repository);
  const ref = `refs/heads/${opts.branch ?? BRANCH}`;
  const before = repo.refs.get(ref);
  if (!before) throw new Error(`Unknown branch ${opts.branch}`);
  const files = store.files(store.commits.get(before)!.tree);
  for (const [path, content] of Object.entries(opts.files)) {
    if (content === null) files.delete(path);
    else files.set(path, { path, mode: "100644", type: "blob", sha: store.addBlob(Buffer.from(content)) });
  }
  const who = {
    ...(opts.author ?? { name: "Mock Editor", email: "editor@example.com" }),
    date: new Date().toISOString(),
  };
  const commit = store.addCommit({
    tree: store.buildTree(files),
    parents: [before],
    message: opts.message ?? "Edit on GitHub",
    author: who,
    committer: who,
  });
  repo.refs.set(ref, commit.sha);
  const target = opts.webhook === undefined ? repo.webhook : opts.webhook;
  const delivery = target
    ? await deliverWebhook(target, "push", pushPayload(null, before, commit.sha, ref))
    : null;
  return { commit: commit.sha, before, ref, delivery };
}

/** Uninstalls, suspends or unsuspends an installation and sends GitHub's `installation` event for it. */
export async function changeInstallation(
  action: "deleted" | "suspend" | "unsuspend",
  target: WebhookTarget | null = repo.webhook,
  id: number = INSTALLATION_ID,
) {
  const found = installations.get(id);
  if (!found) throw new Error(`Unknown installation ${id}`);
  if (action === "deleted") found.installed = false;
  else found.suspendedAt = action === "suspend" ? new Date().toISOString().replace(/\.\d+Z$/, "Z") : null;
  const payload = {
    action,
    installation: installationView(null, found),
    repositories: found.repositories.map((name) => ({
      id: repo.repoId,
      name,
      full_name: `${found.account.login}/${name}`,
      private: true,
    })),
    requester: null,
    sender: { login: "mock-user", id: 800002, type: "User" },
  };
  return target ? deliverWebhook(target, "installation", payload) : null;
}

export const sendUninstall = (target: WebhookTarget | null = repo.webhook) =>
  changeInstallation("deleted", target);

export function listFiles(branch = BRANCH, repository?: string): Record<string, string> {
  choose(repository);
  const tree = resolveTree(branch);
  if (!tree) return {};
  return Object.fromEntries(
    [...repo.store.files(tree)].map(([p, e]) => [p, repo.store.blobs.get(e.sha)!.toString("utf8")]),
  );
}

export function githubHandler(ctx: Ctx): boolean {
  const { method, path } = ctx;
  choose();

  const conv = path.match(/^\/app-manifests\/([^/]+)\/conversions$/);
  if (conv && method === "POST") {
    const code = decodeURIComponent(conv[1]!);
    const rec = manifests.get(code);
    manifests.delete(code);
    if (!rec || rec.expiresAt <= Date.now()) fail(SERVICE, 404, { message: "Not Found" });
    const m = rec!.manifest;
    const slug = slugOf(String(m.name ?? "mock app"));
    const clientId = `Iv1.${randomBytes(8).toString("hex")}`;
    const clientSecret = randomBytes(20).toString("hex");
    clients.set(clientId, clientSecret);
    return send(ctx, 201, {
      id: APP_ID,
      slug,
      node_id: "A_mock",
      name: m.name ?? "Mock app",
      owner: { login: OWNER, id: 800001, type: "Organization" },
      description: "",
      external_url: m.url ?? "",
      html_url: `https://github.com/apps/${slug}`,
      client_id: clientId,
      client_secret: clientSecret,
      webhook_secret: process.env.GITHUB_WEBHOOK_SECRET || randomBytes(20).toString("hex"),
      pem: generatedPem(),
      permissions: { metadata: "read", ...(m.default_permissions ?? {}) },
      events: m.default_events ?? [],
    });
  }

  let m = path.match(/^\/app\/installations\/(\d+)\/access_tokens$/);
  if (m && method === "POST") {
    checkAppJwt(ctx);
    const found = active(Number(m[1]));
    if (!found) return fail(SERVICE, 404, { message: "Not Found" });
    if (found.suspendedAt) return fail(SERVICE, 403, { message: "This installation has been suspended" });
    const rec = issueToken(SERVICE, String(found.id), { prefix: "ghs_mock", ttlSeconds: 3600 });
    return send(ctx, 201, {
      token: rec.token,
      expires_at: new Date(rec.expiresAt).toISOString().replace(/\.\d+Z$/, "Z"),
      permissions: permissionsFor(),
      repository_selection: "selected",
      repositories: found.repositories.map((name) => repoObject(ctx, found.account, name)),
    });
  }

  m = path.match(/^\/app\/installations\/(\d+)$/);
  if (m && method === "GET") {
    checkAppJwt(ctx);
    const found = active(Number(m[1]));
    if (!found) return fail(SERVICE, 404, { message: "Not Found" });
    return send(ctx, 200, installationView(ctx, found));
  }

  if (path === "/user/installations" && method === "GET") {
    if (!isLive(lookupToken(USER_SERVICE, bearer(ctx)))) fail(SERVICE, 401, { message: "Bad credentials" });
    const mine = [...installations.values()].filter((i) => i.installed && i.userAccess);
    return send(ctx, 200, {
      total_count: mine.length,
      installations: mine.map((i) => installationView(ctx, i)),
    });
  }

  m = path.match(/^\/applications\/([^/]+)\/token$/);
  if (m && method === "DELETE") {
    const basic = /^Basic (.+)$/i.exec(header(ctx, "authorization") ?? "")?.[1] ?? "";
    const [id] = Buffer.from(basic, "base64").toString("utf8").split(":");
    if (id !== decodeURIComponent(m[1]!)) fail(SERVICE, 401, { message: "Bad credentials" });
    revokeToken(String(body(ctx).access_token ?? ""));
    ctx.res.writeHead(204);
    ctx.res.end();
    return true;
  }

  if (path === "/installation/repositories" && method === "GET") {
    const found = requireToken(ctx);
    const size = Math.min(Number(ctx.query.get("per_page")) || 30, 100);
    const page = Math.max(Number(ctx.query.get("page")) || 1, 1);
    const from = (page - 1) * size;
    const next = `${base(ctx)}/installation/repositories?per_page=${size}&page=${page + 1}`;
    return send(
      ctx,
      200,
      {
        total_count: found.repositories.length,
        repository_selection: "selected",
        repositories: found.repositories
          .map((name, order) => repoObject(ctx, found.account, name, order))
          .slice(from, from + size),
      },
      from + size < found.repositories.length ? { link: `<${next}>; rel="next"` } : {},
    );
  }

  m = path.match(/^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/);
  if (!m) return false;
  const holder = requireToken(ctx);
  if (m[1] !== holder.account.login || !holder.repositories.includes(m[2]!))
    fail(SERVICE, 404, { message: "Not Found" });
  const rest = m[3] ?? "";
  const { store } = choose(m[2]);

  if (rest === "") return send(ctx, 200, repoObject(ctx, holder.account, m[2]!));

  if (rest === "/branches" && method === "GET") {
    const heads = [...repo.refs].filter(([ref]) => ref.startsWith("refs/heads/"));
    return send(
      ctx,
      200,
      heads.map(([ref, sha]) => ({
        name: ref.slice("refs/heads/".length),
        commit: { sha, url: `${repoUrl(ctx)}/commits/${sha}` },
        protected: false,
      })),
    );
  }

  if (rest === "/commits" && method === "GET") {
    const start = ctx.query.get("sha") ?? BRANCH;
    const head = repo.refs.get(`refs/heads/${start}`) ?? (store.commits.has(start) ? start : undefined);
    if (!head) fail(SERVICE, 404, { message: "Not Found" });
    const onlyPath = ctx.query.get("path");
    const perPage = Math.min(Math.max(Number(ctx.query.get("per_page") ?? 30) || 30, 1), 100);
    const out: unknown[] = [];
    let sha: string | undefined = head;
    while (sha && out.length < perPage) {
      const c: CommitObject = store.commits.get(sha)!;
      const parent = c.parents[0] ? store.commits.get(c.parents[0]) : undefined;
      const touched =
        !onlyPath ||
        store.files(c.tree).get(onlyPath)?.sha !==
          (parent ? store.files(parent.tree).get(onlyPath)?.sha : undefined);
      if (touched) {
        const view = commitView(ctx, sha);
        out.push({
          sha,
          node_id: view.node_id,
          url: `${repoUrl(ctx)}/commits/${sha}`,
          html_url: view.html_url,
          commit: {
            author: c.author,
            committer: c.committer,
            message: c.message,
            tree: view.tree,
            url: view.url,
          },
          parents: view.parents,
        });
      }
      sha = c.parents[0];
    }
    return send(ctx, 200, out);
  }

  let r = rest.match(/^\/git\/ref\/(.+)$/);
  if (r && method === "GET") {
    const ref = `refs/${decodeURIComponent(r[1]!)}`;
    if (!repo.refs.has(ref)) fail(SERVICE, 404, { message: "Not Found" });
    return send(ctx, 200, refView(ctx, ref));
  }

  if (rest === "/git/refs" && method === "POST") {
    const b = body(ctx);
    if (typeof b.ref !== "string" || !SHA.test(b.sha ?? "") || !store.commits.has(b.sha))
      fail(SERVICE, 422, { message: "Object does not exist" });
    if (repo.refs.has(b.ref)) fail(SERVICE, 422, { message: "Reference already exists" });
    repo.refs.set(b.ref, b.sha);
    return send(ctx, 201, refView(ctx, b.ref));
  }

  r = rest.match(/^\/git\/refs\/(.+)$/);
  if (r && method === "PATCH") {
    const ref = `refs/${decodeURIComponent(r[1]!)}`;
    const b = body(ctx);
    const current = repo.refs.get(ref);
    if (!current) fail(SERVICE, 422, { message: "Reference does not exist" });
    if (!SHA.test(b.sha ?? "") || !store.commits.has(b.sha))
      fail(SERVICE, 422, { message: "Object does not exist" });
    if (!b.force && !isAncestor(current!, b.sha))
      fail(SERVICE, 422, { message: "Update is not a fast forward" });
    repo.refs.set(ref, b.sha);
    fireAndForgetPush(ctx, current!, b.sha, ref, !!b.force);
    return send(ctx, 200, refView(ctx, ref));
  }

  r = rest.match(/^\/git\/commits\/([0-9a-f]{40})$/);
  if (r && method === "GET") {
    if (!store.commits.has(r[1]!)) fail(SERVICE, 404, { message: "Not Found" });
    return send(ctx, 200, commitView(ctx, r[1]!));
  }

  if (rest === "/git/commits" && method === "POST") {
    const b = body(ctx);
    if (typeof b.message !== "string" || !b.message)
      fail(SERVICE, 422, { message: "Invalid request.\n\nFor 'properties/message', nil is not a string." });
    if (!SHA.test(b.tree ?? "") || !store.trees.has(b.tree))
      fail(SERVICE, 422, { message: "Tree SHA does not exist" });
    const parents: string[] = b.parents ?? [];
    for (const p of parents)
      if (!store.commits.has(p)) fail(SERVICE, 422, { message: "Parent SHA does not exist" });
    const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    const author = {
      name: b.author?.name ?? "Mock App[bot]",
      email: b.author?.email ?? "app@users.noreply.example.com",
      date: b.author?.date ?? now,
    };
    const committer = {
      name: b.committer?.name ?? author.name,
      email: b.committer?.email ?? author.email,
      date: b.committer?.date ?? author.date,
    };
    const c = store.addCommit({ tree: b.tree, parents, message: b.message, author, committer });
    return send(ctx, 201, commitView(ctx, c.sha));
  }

  r = rest.match(/^\/git\/trees\/(.+)$/);
  if (r && method === "GET") {
    const sha = resolveTree(decodeURIComponent(r[1]!));
    if (!sha) fail(SERVICE, 404, { message: "Not Found" });
    return send(ctx, 200, treeView(ctx, sha!, ctx.query.has("recursive")));
  }

  if (rest === "/git/trees" && method === "POST") {
    const b = body(ctx);
    if (!Array.isArray(b.tree))
      fail(SERVICE, 422, { message: "Invalid request.\n\nFor 'properties/tree', nil is not an array." });
    if (b.base_tree !== undefined && !store.trees.has(b.base_tree))
      fail(SERVICE, 422, { message: "The tree creation failed because the base_tree sha does not exist" });
    const files = b.base_tree ? store.files(b.base_tree) : new Map<string, TreeEntry>();
    for (const item of b.tree as any[]) {
      const path = String(item.path ?? "");
      if (!path || path.startsWith("/") || path.includes("//") || path.split("/").includes(".."))
        fail(SERVICE, 422, { message: "tree.path contains a malformed path component" });
      if (item.type === "tree")
        fail(SERVICE, 422, {
          message: "Nested tree entries are not supported by the mock; send full file paths",
        });
      if (item.sha === null) {
        if (!files.has(path))
          fail(SERVICE, 422, { message: `GitRPC::BadObjectState: cannot delete ${path}, it does not exist` });
        files.delete(path);
        continue;
      }
      if ((item.sha === undefined) === (item.content === undefined))
        fail(SERVICE, 422, { message: "Must supply only one of tree[].sha or tree[].content" });
      let sha = item.sha as string;
      if (item.content !== undefined) sha = store.addBlob(Buffer.from(String(item.content)));
      else if (!store.blobs.has(sha)) fail(SERVICE, 422, { message: `tree.sha ${sha} does not exist` });
      files.set(path, { path, mode: item.mode ?? "100644", type: "blob", sha });
    }
    return send(ctx, 201, treeView(ctx, store.buildTree(files), true));
  }

  r = rest.match(/^\/git\/blobs\/([0-9a-f]{40})$/);
  if (r && method === "GET") {
    const blob = store.blobs.get(r[1]!);
    if (!blob) fail(SERVICE, 404, { message: "Not Found" });
    return send(ctx, 200, {
      sha: r[1],
      node_id: `B_${r[1]!.slice(0, 12)}`,
      size: blob!.length,
      url: `${repoUrl(ctx)}/git/blobs/${r[1]}`,
      content: wrap60(blob!),
      encoding: "base64",
    });
  }

  if (rest === "/git/blobs" && method === "POST") {
    const b = body(ctx);
    if (typeof b.content !== "string")
      fail(SERVICE, 422, { message: "Invalid request.\n\nFor 'properties/content', nil is not a string." });
    const encoding = b.encoding ?? "utf-8";
    if (encoding !== "utf-8" && encoding !== "base64")
      fail(SERVICE, 422, { message: 'Invalid request.\n\n"encoding" is not a valid enum value' });
    const sha = store.addBlob(
      encoding === "base64" ? Buffer.from(b.content, "base64") : Buffer.from(b.content),
    );
    return send(ctx, 201, { url: `${repoUrl(ctx)}/git/blobs/${sha}`, sha });
  }

  r = rest.match(/^\/contents\/(.*)$/);
  if (r && method === "GET") {
    const path = decodeURIComponent(r[1]!).replace(/\/$/, "");
    const tree = resolveTree(ctx.query.get("ref") ?? undefined);
    if (!tree) fail(SERVICE, 404, { message: "No commit found for the ref " + ctx.query.get("ref") });
    const all = store.flatten(tree!);
    const entry = path === "" ? undefined : all.find((e) => e.path === path);
    const ref = ctx.query.get("ref") ?? BRANCH;
    const view = (e: TreeEntry, withContent: boolean) => {
      const name = e.path.split("/").pop()!;
      const self = `${repoUrl(ctx)}/contents/${e.path}?ref=${ref}`;
      const isDir = e.type === "tree";
      const blob = isDir ? undefined : store.blobs.get(e.sha)!;
      return {
        type: isDir ? "dir" : "file",
        ...(withContent && blob ? { encoding: "base64", content: wrap60(blob) } : {}),
        size: isDir ? 0 : blob!.length,
        name,
        path: e.path,
        sha: e.sha,
        url: self,
        git_url: `${repoUrl(ctx)}/git/${isDir ? "trees" : "blobs"}/${e.sha}`,
        html_url: `https://github.com/${OWNER}/${repo.name}/${isDir ? "tree" : "blob"}/${ref}/${e.path}`,
        download_url: isDir
          ? null
          : `https://raw.githubusercontent.com/${OWNER}/${repo.name}/${ref}/${e.path}`,
        _links: {
          self,
          git: `${repoUrl(ctx)}/git/${isDir ? "trees" : "blobs"}/${e.sha}`,
          html: `https://github.com/${OWNER}/${repo.name}/${isDir ? "tree" : "blob"}/${ref}/${e.path}`,
        },
      };
    };
    if (entry && entry.type !== "tree") return send(ctx, 200, view(entry, true));
    const prefix = path === "" ? "" : `${path}/`;
    if (entry || path === "") {
      const children = all.filter(
        (e) => e.path.startsWith(prefix) && !e.path.slice(prefix.length).includes("/"),
      );
      return send(
        ctx,
        200,
        children.map((e) => view(e, false)),
      );
    }
    return fail(SERVICE, 404, { message: "Not Found" });
  }

  return false;
}

function isAncestor(ancestor: string, descendant: string): boolean {
  const seen = new Set<string>();
  const stack = [descendant];
  while (stack.length) {
    const sha = stack.pop()!;
    if (sha === ancestor) return true;
    if (seen.has(sha)) continue;
    seen.add(sha);
    stack.push(...(repo.store.commits.get(sha)?.parents ?? []));
  }
  return false;
}

function isReachableHook(value: unknown): boolean {
  try {
    const host = new URL(String(value)).hostname;
    return !(host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127\./.test(host));
  } catch {
    return false;
  }
}

/**
 * "Sign in with the App" (the web application flow). The mock approves at once; add `mock_outcome=denied` to the
 * address to simulate Cancel. The code works once and only with the same redirect URI and PKCE verifier.
 */
function userAuthorization(ctx: Ctx): boolean {
  if (ctx.method === "GET" && ctx.path === "/login/oauth/authorize") {
    const q = ctx.query;
    let back: URL;
    try {
      back = new URL(q.get("redirect_uri") ?? "");
    } catch {
      return send(ctx, 400, { message: "redirect_uri is required" });
    }
    if (!q.get("client_id")) return send(ctx, 404, { message: "Not Found" });
    if (q.get("mock_outcome") === "denied") {
      back.searchParams.set("error", "access_denied");
      back.searchParams.set("error_description", "The user has denied your application access.");
    } else {
      back.searchParams.set(
        "code",
        issueCode(USER_SERVICE, {
          clientId: q.get("client_id"),
          redirectUri: q.get("redirect_uri"),
          challenge: q.get("code_challenge"),
        }),
      );
    }
    const state = q.get("state");
    if (state) back.searchParams.set("state", state);
    ctx.res.writeHead(302, { location: back.toString() });
    ctx.res.end();
    return true;
  }
  if (ctx.method === "POST" && ctx.path === "/login/oauth/access_token") {
    // GitHub answers errors here with status 200 and an `error` field.
    const refuse = (error: string) => send(ctx, 200, { error, error_description: `Mock: ${error}` });
    const b = body(ctx);
    const known = clients.get(String(b.client_id));
    if (!b.client_id || !b.client_secret || (known && known !== b.client_secret))
      return refuse("incorrect_client_credentials");
    const issued = takeCode(USER_SERVICE, b.code);
    if (!issued || issued.clientId !== b.client_id) return refuse("bad_verification_code");
    if (issued.redirectUri !== b.redirect_uri) return refuse("redirect_uri_mismatch");
    const challenge = createHash("sha256")
      .update(String(b.code_verifier ?? ""))
      .digest("base64url");
    if (issued.challenge && issued.challenge !== challenge) return refuse("bad_verification_code");
    const token = issueToken(USER_SERVICE, "mock-user", { prefix: "ghu_mock", ttlSeconds: 28800 });
    return send(ctx, 200, { access_token: token.token, expires_in: 28800, scope: "", token_type: "bearer" });
  }
  return false;
}

/** The page GitHub shows when the App is installed. The mock approves at once and returns to the Studio's Setup URL. */
export function githubWebHandler(ctx: Ctx): boolean {
  if (userAuthorization(ctx)) return true;
  if (
    ctx.method === "POST" &&
    /^\/(settings\/apps\/new|organizations\/[^/]+\/settings\/apps\/new)$/.test(ctx.path)
  ) {
    let manifest: Record<string, any>;
    try {
      manifest = JSON.parse(String(body(ctx).manifest ?? ""));
    } catch {
      return send(ctx, 400, { message: "The manifest is missing or is not valid JSON" });
    }
    let back: URL;
    try {
      back = new URL(String(manifest.redirect_url));
    } catch {
      return send(ctx, 400, { message: "The manifest needs a redirect_url" });
    }
    // Like GitHub: a local webhook address is refused, even with `active: false`. A manifest without a webhook is fine.
    const hook = manifest.hook_attributes;
    if (hook && !isReachableHook(hook.url)) {
      return send(ctx, 422, {
        message: "Hook url is not supported because it isn't reachable over the public Internet (localhost)",
      });
    }
    const code = randomBytes(20).toString("hex");
    manifests.set(code, { manifest, expiresAt: Date.now() + MANIFEST_CODE_TTL_MS });
    back.searchParams.set("code", code);
    const state = ctx.query.get("state");
    if (state) back.searchParams.set("state", state);
    ctx.res.writeHead(302, { location: back.toString() });
    ctx.res.end();
    return true;
  }
  const m = ctx.path.match(/^\/apps\/([^/]+)\/installations\/new$/);
  if (!m || ctx.method !== "GET") return false;
  const back = new URL(process.env.GITHUB_SETUP_URL ?? "http://localhost:3000/api/github/callback");
  back.searchParams.set("installation_id", String(installTarget));
  back.searchParams.set("setup_action", configured.has(installTarget) ? "update" : "install");
  configured.add(installTarget);
  const state = ctx.query.get("state");
  if (state) back.searchParams.set("state", state);
  ctx.res.writeHead(302, { location: back.toString() });
  ctx.res.end();
  return true;
}
