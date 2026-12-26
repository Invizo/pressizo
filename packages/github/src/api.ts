import { createAppAuth } from "@octokit/auth-app";
import { Octokit } from "@octokit/rest";
import type { GithubConfig } from "./config";

/** A GitHub call that failed, with the HTTP status when there was one. */
export class GithubError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "GithubError";
  }
}

/** The Studio itself refused: no Owner has approved this installation. Nothing was sent to GitHub. */
export class NotApprovedError extends GithubError {
  constructor() {
    super("This installation is not approved in the Studio.", 403);
    this.name = "NotApprovedError";
  }
}

/** The branch moved after the save started (GitHub answers 422 or 409 to a non fast forward ref update). */
export class RefMovedError extends GithubError {
  constructor() {
    super("The branch moved while saving.", 422);
    this.name = "RefMovedError";
  }
}

export type RepoInfo = {
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  private: boolean;
  /** The last push. Null for a repository without one. */
  pushedAt: Date | null;
};
export type BranchInfo = { name: string; sha: string };
export type DirEntry = { name: string; path: string; type: "file" | "dir"; sha: string };
export type FileContent = { text: string; sha: string };
export type CommitInfo = {
  sha: string;
  message: string;
  authorName: string;
  authorEmail: string | null;
  date: string;
};
export type TreeEntryInput =
  { path: string; content: string } | { path: string; blobSha: string } | { path: string; delete: true };

/**
 * Everything the Studio does on GitHub, as one small interface. The real one talks to the REST API with the
 * installation's short-lived token; tests and the mock servers use the same implementation pointed at the mock.
 */
export interface GithubApi {
  listRepositories(): Promise<RepoInfo[]>;
  listBranches(owner: string, repo: string): Promise<BranchInfo[]>;
  branchHead(owner: string, repo: string, branch: string): Promise<string>;
  commitTree(owner: string, repo: string, commitSha: string): Promise<string>;
  /** null when the path does not exist at that ref. */
  getFile(owner: string, repo: string, path: string, ref: string): Promise<FileContent | null>;
  /** null when the folder does not exist at that ref. */
  listDirectory(owner: string, repo: string, path: string, ref: string): Promise<DirEntry[] | null>;
  history(owner: string, repo: string, path: string, ref: string, limit: number): Promise<CommitInfo[]>;
  createBlob(owner: string, repo: string, content: Buffer): Promise<string>;
  createTree(owner: string, repo: string, baseTree: string, entries: TreeEntryInput[]): Promise<string>;
  createCommit(
    owner: string,
    repo: string,
    input: { message: string; tree: string; parent: string },
  ): Promise<string>;
  /** Moves the branch to `sha` without force. Throws RefMovedError when it is not a fast forward. */
  updateBranch(owner: string, repo: string, branch: string, sha: string): Promise<void>;
}

function wrap(error: unknown): never {
  if (error instanceof GithubError) throw error;
  const status =
    typeof error === "object" && error && "status" in error
      ? Number((error as { status: unknown }).status)
      : null;
  const message = error instanceof Error ? error.message : "GitHub request failed";
  throw new GithubError(message, Number.isFinite(status) ? status : null);
}

/** One installation as GitHub describes it. */
export type InstallationInfo = {
  id: string;
  account: string;
  accountType: string | null;
  suspendedAt: Date | null;
};

type RawInstallation = {
  id: number;
  account: unknown;
  suspended_at: string | null;
};

function toInstallation(raw: RawInstallation): InstallationInfo {
  // An enterprise account has a slug instead of a login.
  const account = (raw.account ?? {}) as { login?: string; slug?: string; type?: string };
  return {
    id: String(raw.id),
    account: account.login ?? account.slug ?? "",
    accountType: account.type ?? null,
    suspendedAt: raw.suspended_at ? new Date(raw.suspended_at) : null,
  };
}

/** Asks GitHub as the App itself (App JWT). Null when the App has no such installation. */
export async function fetchInstallation(
  cfg: GithubConfig,
  installationId: string,
): Promise<InstallationInfo | null> {
  const octokit = new Octokit({
    baseUrl: cfg.apiUrl,
    authStrategy: createAppAuth,
    auth: { appId: cfg.appId, privateKey: cfg.privateKey },
    userAgent: "pressizo",
  });
  try {
    const { data } = await octokit.rest.apps.getInstallation({ installation_id: Number(installationId) });
    return toInstallation(data);
  } catch (error) {
    if (typeof error === "object" && error && (error as { status?: number }).status === 404) return null;
    return wrap(error);
  }
}

/** Installations of the App that the person behind a user access token can access. */
export async function fetchUserInstallations(
  cfg: GithubConfig,
  userToken: string,
): Promise<InstallationInfo[]> {
  const octokit = new Octokit({ baseUrl: cfg.apiUrl, auth: userToken, userAgent: "pressizo" });
  try {
    const found = await octokit.paginate(octokit.rest.apps.listInstallationsForAuthenticatedUser, {
      per_page: 100,
    });
    return found.map(toInstallation);
  } catch (error) {
    return wrap(error);
  }
}

/**
 * Uses @octokit/rest with @octokit/auth-app: signs a short lived App JWT, swaps it for an installation token and renews
 * it. `allowed` runs before every call and throws to stop it; `githubApi` in deps.ts passes the approval check.
 */
export function createGithubApi(
  cfg: GithubConfig,
  installationId: number | string,
  allowed: () => Promise<void> = async () => {},
): GithubApi {
  const octokit = new Octokit({
    baseUrl: cfg.apiUrl,
    authStrategy: createAppAuth,
    auth: { appId: cfg.appId, privateKey: cfg.privateKey, installationId: Number(installationId) },
    userAgent: "pressizo",
  });
  const call = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      await allowed();
      return await run();
    } catch (error) {
      return wrap(error);
    }
  };
  const missing = async <T>(run: () => Promise<T>): Promise<T | null> => {
    try {
      await allowed();
      return await run();
    } catch (error) {
      if (typeof error === "object" && error && (error as { status?: number }).status === 404) return null;
      return wrap(error);
    }
  };

  return {
    listRepositories: () =>
      call(async () => {
        const repos = await octokit.paginate(octokit.rest.apps.listReposAccessibleToInstallation, {
          per_page: 100,
        });
        return repos.map((r) => ({
          owner: r.owner.login,
          name: r.name,
          fullName: r.full_name,
          defaultBranch: r.default_branch ?? "main",
          private: r.private,
          pushedAt: r.pushed_at ? new Date(r.pushed_at) : null,
        }));
      }),
    listBranches: (owner, repo) =>
      call(async () => {
        const branches = await octokit.paginate(octokit.rest.repos.listBranches, {
          owner,
          repo,
          per_page: 100,
        });
        return branches.map((b) => ({ name: b.name, sha: b.commit.sha }));
      }),
    branchHead: (owner, repo, branch) =>
      call(async () => {
        const { data } = await octokit.rest.git.getRef({ owner, repo, ref: `heads/${branch}` });
        return data.object.sha;
      }),
    commitTree: (owner, repo, commitSha) =>
      call(async () => {
        const { data } = await octokit.rest.git.getCommit({ owner, repo, commit_sha: commitSha });
        return data.tree.sha;
      }),
    getFile: (owner, repo, path, ref) =>
      missing(async () => {
        const { data } = await octokit.rest.repos.getContent({ owner, repo, path, ref });
        if (Array.isArray(data) || data.type !== "file") throw new GithubError(`${path} is not a file`, 422);
        return { text: Buffer.from(data.content, "base64").toString("utf8"), sha: data.sha };
      }),
    listDirectory: (owner, repo, path, ref) =>
      missing(async () => {
        const { data } = await octokit.rest.repos.getContent({ owner, repo, path, ref });
        if (!Array.isArray(data)) return [];
        return data.map((e) => ({
          name: e.name,
          path: e.path,
          type: e.type === "dir" ? ("dir" as const) : ("file" as const),
          sha: e.sha,
        }));
      }),
    history: (owner, repo, path, ref, limit) =>
      call(async () => {
        const { data } = await octokit.rest.repos.listCommits({
          owner,
          repo,
          sha: ref,
          path,
          per_page: Math.min(limit, 100),
        });
        return data.map((c) => ({
          sha: c.sha,
          message: c.commit.message,
          authorName: c.commit.author?.name ?? "",
          authorEmail: c.commit.author?.email ?? null,
          date: c.commit.author?.date ?? c.commit.committer?.date ?? new Date(0).toISOString(),
        }));
      }),
    createBlob: (owner, repo, content) =>
      call(async () => {
        const { data } = await octokit.rest.git.createBlob({
          owner,
          repo,
          content: content.toString("base64"),
          encoding: "base64",
        });
        return data.sha;
      }),
    createTree: (owner, repo, baseTree, entries) =>
      call(async () => {
        const { data } = await octokit.rest.git.createTree({
          owner,
          repo,
          base_tree: baseTree,
          tree: entries.map((e) => {
            if ("delete" in e)
              return { path: e.path, mode: "100644" as const, type: "blob" as const, sha: null };
            if ("blobSha" in e)
              return { path: e.path, mode: "100644" as const, type: "blob" as const, sha: e.blobSha };
            return { path: e.path, mode: "100644" as const, type: "blob" as const, content: e.content };
          }),
        });
        return data.sha;
      }),
    createCommit: (owner, repo, input) =>
      call(async () => {
        const { data } = await octokit.rest.git.createCommit({
          owner,
          repo,
          message: input.message,
          tree: input.tree,
          parents: [input.parent],
        });
        return data.sha;
      }),
    updateBranch: async (owner, repo, branch, sha) => {
      try {
        await allowed();
        await octokit.rest.git.updateRef({ owner, repo, ref: `heads/${branch}`, sha, force: false });
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status === 422 || status === 409) throw new RefMovedError();
        wrap(error);
      }
    },
  };
}
