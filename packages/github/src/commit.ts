import { createHash } from "node:crypto";
import { isSiteFile } from "@studio/core/site/profile";
import { getSiteProfile, SITE_NOT_SET_UP } from "@studio/core/site/store";
import { getConnection, savingBlockedReason } from "./connection";
import { RefMovedError, GithubError, type GithubApi, type TreeEntryInput } from "./api";
import { fail, githubApi, type Failure, type PostGithub } from "./deps";
import { GITHUB_MESSAGES as M } from "./messages";
import { isStudioPlace, saveInStudio, STUDIO_PLACE } from "./studio-posts";

/** The version GitHub would give a file with this content (the Git blob hash). */
export function gitBlobSha(content: string | Buffer): string {
  const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : content;
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

export type CoAuthor = { name: string; email: string };

const oneLine = (value: string) =>
  value
    .replace(/[\r\n<>]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** `Co-authored-by: Name <email>`, on one line whatever the name or address contains. */
export function coAuthorTrailer(author: CoAuthor): string {
  const email = oneLine(author.email).replace(/\s/g, "");
  const name = oneLine(author.name) || email.split("@")[0] || "member";
  return `Co-authored-by: ${name} <${email}>`;
}

export type CommitAction = "Add" | "Update" | "Delete";

type ChangeWords = {
  action: CommitAction;
  title: string;
  app: string;
  /** One more line under the subject, for example "Restore the version of 19 Dec 2027". */
  detail?: string;
};

/** What a change says about itself, without who made it. */
export function messageOf(input: ChangeWords): string {
  let title = oneLine(input.title);
  if (title.length > 60) title = `${title.slice(0, 59).trimEnd()}...`;
  const detail = input.detail ? `\n\n${oneLine(input.detail)}` : "";
  return `${input.action} post "${title}" (${oneLine(input.app)})${detail}`;
}

export const buildCommitMessage = (input: ChangeWords & { coAuthor: CoAuthor }): string =>
  `${messageOf(input)}\n\n${coAuthorTrailer(input.coAuthor)}`;

export type SaveFile = {
  path: string;
  text?: string;
  bytes?: Buffer;
  delete?: boolean;
  /**
   * The blob sha of the file when the member last read it. A different sha on GitHub is a conflict.
   * null: the file must not exist yet. undefined: no check (new images).
   */
  expectedSha?: string | null;
};

export type SaveInput = {
  action: CommitAction;
  title: string;
  app: string;
  coAuthor: CoAuthor;
  files: SaveFile[];
  /** See buildCommitMessage. */
  detail?: string;
};

export type Conflict = {
  path: string;
  /** What is on GitHub now; null when the file was deleted there. */
  theirs: { text: string; sha: string } | null;
};

export type SaveResult =
  | { ok: true; commitSha: string | null; unchanged: boolean; files: { path: string; sha: string | null }[] }
  | (Failure & { code: "conflict"; conflict: Conflict })
  | Failure;

const MAX_ATTEMPTS = 4;

/**
 * Writes the files as one commit on the connected branch, or as one change in the Studio when posts are kept there.
 *
 * Each file is checked against the version the member last read; if GitHub has a different one the save stops
 * and returns their version (the member's own text is never touched here, so the editor keeps it). The commit
 * is built on the current head and the branch is moved without force. If the branch moved in the meantime
 * (someone pushed something else), the checks run again on the new head; only a change to one of these
 * files makes it a conflict.
 */
export async function saveFiles(deps: PostGithub, input: SaveInput): Promise<SaveResult> {
  const site = await getSiteProfile(deps.db);
  const connection = site?.inStudio ? STUDIO_PLACE : await getConnection(deps.db);
  const blocked = savingBlockedReason(connection);
  if (blocked || !connection) return fail(409, "saving_blocked", blocked ?? M.notConnected);
  if (input.files.length === 0) return fail(422, "no_files", "There is nothing to save.");
  if (!site) return SITE_NOT_SET_UP;
  // Posts and their images only: nothing else in the repository can be written by a save.
  for (const f of input.files)
    if (!isSiteFile(site, f.path))
      return fail(422, "path_not_allowed", "That file is outside the blog folders.");
  if (isStudioPlace(connection)) return saveInStudio(deps.db, input);

  const api = githubApi(deps, connection.installationId);
  const { owner, repo, branch } = connection;
  try {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const head = await api.branchHead(owner, repo, branch);
      const checked = await checkVersions(api, owner, repo, head, input.files);
      if ("conflict" in checked)
        return { ...fail(409, "conflict", M.conflict), code: "conflict", conflict: checked.conflict };

      const changed = input.files.filter((f) => !checked.unchanged.has(f.path));
      const summary = input.files.map((f) => ({
        path: f.path,
        sha: f.delete ? null : gitBlobSha(f.text !== undefined ? f.text : (f.bytes ?? Buffer.alloc(0))),
      }));
      if (changed.length === 0) return { ok: true, commitSha: null, unchanged: true, files: summary };

      const entries: TreeEntryInput[] = [];
      for (const f of changed) {
        if (f.delete) entries.push({ path: f.path, delete: true });
        else if (f.bytes) entries.push({ path: f.path, blobSha: await api.createBlob(owner, repo, f.bytes) });
        else entries.push({ path: f.path, content: f.text ?? "" });
      }
      const baseTree = await api.commitTree(owner, repo, head);
      const tree = await api.createTree(owner, repo, baseTree, entries);
      const commit = await api.createCommit(owner, repo, {
        message: buildCommitMessage(input),
        tree,
        parent: head,
      });
      try {
        await api.updateBranch(owner, repo, branch, commit);
      } catch (error) {
        if (error instanceof RefMovedError) continue;
        throw error;
      }
      return { ok: true, commitSha: commit, unchanged: false, files: summary };
    }
    return fail(409, "busy", M.saveBusy);
  } catch (error) {
    if (error instanceof GithubError && (error.status === 401 || error.status === 404))
      return fail(502, "github_unreachable", M.saveGithubGone);
    return fail(502, "github_failed", M.githubFailed);
  }
}

async function checkVersions(
  api: GithubApi,
  owner: string,
  repo: string,
  head: string,
  files: SaveFile[],
): Promise<{ conflict: Conflict } | { unchanged: Set<string> }> {
  const unchanged = new Set<string>();
  for (const f of files) {
    const wanted = f.delete ? null : gitBlobSha(f.text !== undefined ? f.text : (f.bytes ?? Buffer.alloc(0)));
    if (f.expectedSha === undefined && wanted === null) continue;
    const current = await api.getFile(owner, repo, f.path, head);
    if (f.expectedSha !== undefined && (current?.sha ?? null) !== f.expectedSha) {
      return {
        conflict: { path: f.path, theirs: current ? { text: current.text, sha: current.sha } : null },
      };
    }
    if ((current?.sha ?? null) === wanted) unchanged.add(f.path);
  }
  return { unchanged };
}
