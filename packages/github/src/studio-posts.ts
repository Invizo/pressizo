import { randomBytes } from "node:crypto";
import { and, desc, eq, lte, sql } from "drizzle-orm";
import type { Db } from "@studio/core/db/client";
import { postVersions } from "@studio/core/db/schema";
import { keptInStudio } from "@studio/core/site/storage";
import type { CommitInfo, FileContent, GithubApi } from "./api";
import { gitBlobSha, messageOf, type SaveInput, type SaveResult } from "./commit";
import type { RepoConnection } from "./connection";
import { fail } from "./deps";

/**
 * Posts kept in the Studio's own database. They are the same files a repository would hold, with every version, behind
 * the same questions ("the file now", "the file then", "its history"). So saving, review, schedules, history, moving and
 * deleting have one set of rules for both places.
 */

const STUDIO_ID = "studio";
const NEWEST = "newest";

/** Stands where the connected repository stands otherwise. It is never stored. */
export const STUDIO_PLACE: RepoConnection = {
  id: 1,
  installationId: STUDIO_ID,
  owner: STUDIO_ID,
  repo: "posts",
  branch: "",
  status: "connected",
  lastCheckedAt: null,
  lastError: null,
  lastHeadSha: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};
export const isStudioPlace = (c: Pick<RepoConnection, "installationId">): boolean =>
  c.installationId === STUDIO_ID;

/** The part of the GitHub interface that reading a post needs. */
export type PostReader = Pick<GithubApi, "branchHead" | "getFile" | "history">;

type Reads = Pick<Db, "select">;

async function newest(db: Reads, path: string, upTo?: number) {
  const [row] = await db
    .select()
    .from(postVersions)
    .where(and(eq(postVersions.path, path), upTo === undefined ? undefined : lte(postVersions.id, upTo)))
    .orderBy(desc(postVersions.id))
    .limit(1);
  return row ?? null;
}

export const studioReader = (db: Db): PostReader => ({
  branchHead: async () => NEWEST,
  async getFile(_owner, _repo, path, ref): Promise<FileContent | null> {
    let upTo: number | undefined;
    if (ref !== NEWEST) {
      const [change] = await db
        .select({ id: sql<number>`max(${postVersions.id})`.mapWith(Number) })
        .from(postVersions)
        .where(eq(postVersions.changeId, ref));
      if (!change?.id) return null;
      upTo = change.id;
    }
    const row = await newest(db, path, upTo);
    return row && row.text !== null && row.sha !== null ? { text: row.text, sha: row.sha } : null;
  },
  async history(_owner, _repo, path, _ref, limit): Promise<CommitInfo[]> {
    const rows = await db
      .select()
      .from(postVersions)
      .where(eq(postVersions.path, path))
      .orderBy(desc(postVersions.id))
      .limit(limit);
    return rows.map((r) => ({
      sha: r.changeId,
      message: r.message,
      authorName: r.authorName,
      authorEmail: r.authorEmail,
      date: r.at.toISOString(),
    }));
  },
});

/** One writer at a time, so a check and the version that follows it belong together. Held by a change of place too. */
export const lockPosts = (tx: Pick<Db, "execute">) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext('post_versions'))`);

/** 40 hex digits like a commit, because addresses and checks expect that form. */
export const newChangeId = (): string => randomBytes(20).toString("hex");

/** The counterpart of a commit: all files or none, and a file that changed since it was read stops it. */
export async function saveInStudio(db: Db, input: SaveInput): Promise<SaveResult> {
  return db.transaction(async (tx): Promise<SaveResult> => {
    await lockPosts(tx);
    if (!(await keptInStudio(tx)))
      return fail(
        409,
        "place_changed",
        "Where posts are kept was just changed. Reload the page and save again.",
      );
    // Pictures stay in the file library, which already keeps them.
    const files = input.files.filter((f) => f.bytes === undefined);
    const wanted = files.map((f) => ({
      ...f,
      sha: f.delete ? null : gitBlobSha(f.text ?? ""),
    }));
    const changed: typeof wanted = [];
    for (const f of wanted) {
      const row = await newest(tx, f.path);
      const current = row?.sha ?? null;
      if (f.expectedSha !== undefined && current !== f.expectedSha)
        return {
          ...fail(
            409,
            "conflict",
            "Someone saved this post after you opened it. Nothing was overwritten and your text is kept. Compare both versions and choose.",
          ),
          code: "conflict",
          conflict: {
            path: f.path,
            theirs: row && row.text !== null && row.sha !== null ? { text: row.text, sha: row.sha } : null,
          },
        };
      if (current !== f.sha) changed.push(f);
    }
    const summary = wanted.map((f) => ({ path: f.path, sha: f.sha }));
    if (changed.length === 0) return { ok: true, commitSha: null, unchanged: true, files: summary };
    const changeId = newChangeId();
    await tx.insert(postVersions).values(
      changed.map((f) => ({
        path: f.path,
        sha: f.sha,
        text: f.delete ? null : (f.text ?? ""),
        changeId,
        message: messageOf(input),
        authorName: input.coAuthor.name.trim() || input.coAuthor.email,
        authorEmail: input.coAuthor.email || null,
      })),
    );
    return { ok: true, commitSha: changeId, unchanged: false, files: summary };
  });
}
