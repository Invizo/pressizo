import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { record } from "@studio/core/activity/record";
import { knownApps, lockApp } from "@studio/core/apps/lock";
import { DELETE_WORD } from "@studio/core/blog/delete-word";
import { LOCKED_FOR_REVIEW, lockedForReview } from "@studio/core/blog/draft";
import { getPost, searchCondition, type PostRow } from "@studio/core/blog/list";
import {
  isOnSite,
  NEEDS_ALL_SITES,
  onSiteFor,
  outOfReach,
  sitesOf,
  takenSlugs,
  withSites,
  writeSites,
  type ListedSites,
} from "@studio/core/blog/sites";
import { formatInZone } from "@studio/core/blog/time";
import { updatedDate } from "@studio/core/blog/updated";
import { apps, postRevisions, posts, postSites } from "@studio/core/db/schema";
import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";
import { scopeCondition } from "@studio/core/rbac/scope";
import { postPath } from "@studio/core/site/profile";
import { keptInStudio } from "@studio/core/site/storage";
import { GithubError } from "../api";
import { gitBlobSha, saveFiles } from "../commit";
import type { Failure } from "../deps";
import { columnsOf, parsePost } from "../frontmatter";
import { postPlace, readerOf } from "../site";
import { blogNow, logFields, type BlogActor } from "./create";
import { heldSites, type PostDeps } from "./save";

const bad = (status: number, code: string, message: string): Failure => ({
  ok: false,
  status,
  code,
  message,
});
const can = (s: GuardSession, p: string) => effectivePermissions(s).includes(p);
const HISTORY_LIMIT = 30;
const APP_REMOVED = bad(
  409,
  "app_removed",
  "The app of this post was removed from the Studio. Add the app again on Integrations, then restore the post.",
);

export type Revision = {
  sha: string;
  message: string;
  authorName: string;
  authorEmail: string | null;
  date: string;
  /** The newest commit: what the file on GitHub is now. */
  current: boolean;
};

export type HistoryOutcome = { ok: true; revisions: Revision[]; stale: boolean } | Failure;

/** The part of a commit message people read: the subject and the first line under it, without the co-author trailer. */
export function messageForPeople(message: string): string {
  const parts = message
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^co-authored-by:/i.test(l));
  return parts.slice(0, 2).join(" - ");
}

/**
 * The post file's Git history, read from GitHub and cached in the Studio. When GitHub does not answer the
 * cached list is returned and marked stale, so the page still shows something true.
 */
export async function loadHistory(
  deps: PostDeps,
  session: GuardSession,
  postId: string,
): Promise<HistoryOutcome> {
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  if (post.fileSha === null) return { ok: true, revisions: [], stale: false };
  const connected = await postPlace(deps.db);
  if (!connected.ok) return connected;
  const { connection, site } = connected;
  try {
    const api = readerOf(deps.github, connection);
    const head = await api.branchHead(connection.owner, connection.repo, connection.branch);
    const list = await api.history(
      connection.owner,
      connection.repo,
      postPath(site, post.appSlug, post.slug),
      head,
      HISTORY_LIMIT,
    );
    if (list.length > 0) {
      await deps.db
        .insert(postRevisions)
        .values(
          list.map((c) => ({
            postId: post.id,
            commitSha: c.sha,
            message: c.message,
            authorName: c.authorName,
            authorEmail: c.authorEmail,
            committedAt: new Date(c.date),
          })),
        )
        .onConflictDoNothing();
    }
    return {
      ok: true,
      stale: false,
      revisions: list.map((c, i) => ({
        sha: c.sha,
        message: messageForPeople(c.message),
        authorName: c.authorName,
        authorEmail: c.authorEmail,
        date: c.date,
        current: i === 0,
      })),
    };
  } catch (error) {
    if (!(error instanceof GithubError)) throw error;
    const cached = await deps.db
      .select()
      .from(postRevisions)
      .where(eq(postRevisions.postId, post.id))
      .orderBy(desc(postRevisions.committedAt))
      .limit(HISTORY_LIMIT);
    return {
      ok: true,
      stale: true,
      revisions: cached.map((c, i) => ({
        sha: c.commitSha,
        message: messageForPeople(c.message),
        authorName: c.authorName,
        authorEmail: c.authorEmail,
        date: c.committedAt.toISOString(),
        current: i === 0,
      })),
    };
  }
}

export type VersionOutcome = { ok: true; text: string; currentText: string; sha: string } | Failure;

/** One version's text next to the current text, for the comparison. The sha must be one of this file's commits. */
export async function readVersion(
  deps: PostDeps,
  session: GuardSession,
  postId: string,
  sha: string,
): Promise<VersionOutcome> {
  if (!/^[0-9a-f]{7,40}$/i.test(sha)) return bad(400, "bad_sha", "That is not a version of this post.");
  const history = await loadHistory(deps, session, postId);
  if (!history.ok) return history;
  const hit = history.revisions.find((r) => r.sha.startsWith(sha.toLowerCase()));
  if (!hit) return bad(404, "not_found", "That is not a version of this post.");
  const post = (await getPost(deps.db, session, postId))!;
  const connected = await postPlace(deps.db);
  if (!connected.ok) return connected;
  const { connection, site } = connected;
  try {
    const api = readerOf(deps.github, connection);
    const path = postPath(site, post.appSlug, post.slug);
    const head = await api.branchHead(connection.owner, connection.repo, connection.branch);
    const [then, now] = await Promise.all([
      api.getFile(connection.owner, connection.repo, path, hit.sha),
      api.getFile(connection.owner, connection.repo, path, head),
    ]);
    if (!then) return bad(404, "not_found", "That version has no file.");
    return { ok: true, text: then.text, currentText: now?.text ?? "", sha: hit.sha };
  } catch (error) {
    if (!(error instanceof GithubError)) throw error;
    return bad(502, "github_failed", "GitHub did not answer. Try again in a moment.");
  }
}

export type RestoreOutcome = { ok: true; unchanged: boolean; message: string } | Failure;

/**
 * Makes the file equal to an older version, as a new commit (history keeps everything). Needs the right to
 * write posts, and the right to make them visible when the older version differs in `draft` from now,
 * because that changes what the site shows. The editor's unsaved text is dropped: the older version replaces it.
 */
export async function restoreVersion(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
  sha: string,
): Promise<RestoreOutcome> {
  if (!can(session, "blog.write")) return bad(403, "forbidden", "You may not change posts.");
  const version = await readVersion(deps, session, postId, sha);
  if (!version.ok) return version;
  const post = (await getPost(deps.db, session, postId))!;
  if (lockedForReview(session, post.status)) return LOCKED_FOR_REVIEW;
  const connected = await postPlace(deps.db);
  if (!connected.ok) return connected;
  const { site } = connected;
  const parsed = parsePost(version.text, site);
  if (!parsed.ok) {
    return bad(422, "unreadable", `That version cannot be read as a post: ${parsed.errors.join(" ")}`);
  }
  const old = parsed.post;
  const wasLive = post.status === "visible";
  const live = !old.draft;
  if ((wasLive || post.status === "scheduled" || live !== wasLive) && !can(session, "blog.publish")) {
    return bad(
      403,
      "forbidden",
      "That version changes whether the post is published. Restoring it needs the permission to publish posts.",
    );
  }
  if ((wasLive || post.status === "scheduled" || live) && outOfReach(session, post.sites).length > 0)
    return NEEDS_ALL_SITES;
  const when = formatInZone(
    new Date((await versionDate(deps, post, version.sha)) ?? blogNow(deps)),
    deps.timeZone,
  );
  const result = await saveFiles(deps.github, {
    action: "Update",
    title: post.title || post.slug,
    app: post.appSlug,
    coAuthor: { name: actor.name ?? "", email: actor.email ?? "" },
    detail: `Restore the version of ${when} (${version.sha.slice(0, 7)})`,
    files: [{ path: postPath(site, post.appSlug, post.slug), text: version.text, expectedSha: post.fileSha }],
  });
  if (!result.ok) {
    if (result.code === "conflict") {
      return bad(
        409,
        "conflict",
        `The post changed${site.inStudio ? "" : " on GitHub"} after you opened this page. Reload it and try again.`,
      );
    }
    return bad(result.status, result.code, result.message);
  }
  const now = blogNow(deps);
  const status = live ? "visible" : wasLive ? "hidden" : post.status;
  const restored = columnsOf(parsed);
  await deps.db
    .update(posts)
    .set({
      ...restored,
      status,
      scheduledAt: live ? null : post.scheduledAt,
      fileSha: gitBlobSha(version.text),
      lastCommitSha: result.commitSha ?? post.lastCommitSha,
      lastError: null,
      draftBody: null,
      draftFields: null,
      autosavedAt: null,
      ...updatedDate(post, { ...restored, status }, now),
      updatedAt: now,
    })
    .where(eq(posts.id, post.id));
  if (result.commitSha) {
    await deps.db
      .insert(postRevisions)
      .values({
        postId: post.id,
        commitSha: result.commitSha,
        message: `Update post "${(post.title || post.slug).slice(0, 60)}" (${post.appSlug}) - Restore the version of ${when}`,
        authorName: actor.name?.trim() || actor.email || "",
        authorEmail: actor.email,
        committedAt: now,
      })
      .onConflictDoNothing();
  }
  await record(deps.db, {
    ...logFields(actor),
    action: "post.restored",
    targetType: "post",
    targetId: post.id,
    targetLabel: old.title,
    appSlug: post.appSlug,
    details: { from: version.sha, commit: result.commitSha },
  });
  return {
    ok: true,
    unchanged: result.unchanged,
    message: result.unchanged
      ? "That version is the same as the post now, so nothing was changed."
      : `Restored the version of ${when} as a new ${site.inStudio ? "version" : "commit"}.`,
  };
}

async function versionDate(deps: PostDeps, post: PostRow, sha: string): Promise<string | null> {
  const [row] = await deps.db
    .select({ at: postRevisions.committedAt })
    .from(postRevisions)
    .where(and(eq(postRevisions.postId, post.id), eq(postRevisions.commitSha, sha)));
  return row ? row.at.toISOString() : null;
}

export type DeleteOutcome = { ok: true; message: string } | Failure;

/**
 * Deletes a post after DELETE was typed. A post that exists on GitHub is removed with a commit (its history
 * stays in Git); one that was never saved to GitHub is simply dropped. The row is kept, marked deleted, so the
 * post can be restored from the trash.
 */
export async function deletePost(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
  confirm: string,
): Promise<DeleteOutcome> {
  if (!can(session, "blog.delete")) return bad(403, "forbidden", "You may not delete posts.");
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  if (confirm.trim() !== DELETE_WORD) {
    return bad(400, "not_confirmed", `Type ${DELETE_WORD} in capital letters to delete this post.`);
  }
  if (outOfReach(session, post.sites).length > 0) return NEEDS_ALL_SITES;
  let commit: string | null = null;
  const inStudio = await keptInStudio(deps.db);
  if (post.fileSha !== null) {
    const connected = await postPlace(deps.db);
    if (!connected.ok) return connected;
    const { site } = connected;
    const result = await saveFiles(deps.github, {
      action: "Delete",
      title: post.title || post.slug,
      app: post.appSlug,
      coAuthor: { name: actor.name ?? "", email: actor.email ?? "" },
      files: [{ path: postPath(site, post.appSlug, post.slug), delete: true, expectedSha: post.fileSha }],
    });
    if (!result.ok) {
      if (result.code === "conflict") {
        return bad(
          409,
          "conflict",
          `The post changed${site.inStudio ? "" : " on GitHub"} after you opened this page. Reload it and look at the change before deleting.`,
        );
      }
      return bad(result.status, result.code, result.message);
    }
    commit = result.commitSha;
  }
  await deps.db
    .update(posts)
    .set({
      deletedAt: blogNow(deps),
      status: "hidden",
      scheduledAt: null,
      lastCommitSha: commit ?? post.lastCommitSha,
    })
    .where(eq(posts.id, post.id));
  await record(deps.db, {
    ...logFields(actor),
    action: "post.deleted",
    targetType: "post",
    targetId: post.id,
    targetLabel: post.title,
    appSlug: post.appSlug,
    details: { commit },
  });
  return {
    ok: true,
    message: inStudio
      ? "Moved to the trash. It can be restored from there."
      : commit
        ? "Moved to the trash. The file was removed with a commit and can be restored from there."
        : "Moved to the trash. It had never been saved to GitHub.",
  };
}

export type DeletedPost = ListedSites & {
  id: string;
  title: string;
  appSlug: string;
  appName: string;
  deletedAt: Date;
  onGithub: boolean;
};

/** The trash: deleted posts in the member's apps, newest first. Empty for a member who may not delete posts. */
export async function listDeleted(
  deps: Pick<PostDeps, "db">,
  session: GuardSession,
  filters: { app?: string; search?: string; limit?: number; offset?: number } = {},
): Promise<{ items: DeletedPost[]; total: number }> {
  if (!can(session, "blog.delete")) return { items: [], total: 0 };
  const where = and(
    isNotNull(posts.deletedAt),
    scopeCondition(session, posts.appSlug),
    filters.app ? isOnSite(filters.app) : undefined,
    searchCondition(filters.search),
  );
  const there = onSiteFor(session, filters.app);
  const rows = await deps.db
    .select({
      id: posts.id,
      title: posts.title,
      slug: posts.slug,
      appSlug: posts.appSlug,
      appName: apps.name,
      deletedAt: posts.deletedAt,
      fileSha: posts.fileSha,
    })
    .from(posts)
    .innerJoin(apps, eq(apps.slug, posts.appSlug))
    .leftJoin(postSites, there)
    .where(where)
    .orderBy(sql`${posts.deletedAt} desc`, posts.id)
    .limit(filters.limit ?? 50)
    .offset(filters.offset ?? 0);
  const [count] = await deps.db
    .select({ n: sql<number>`count(*)::int` })
    .from(posts)
    .innerJoin(apps, eq(apps.slug, posts.appSlug))
    .leftJoin(postSites, there)
    .where(where);
  return {
    items: (await withSites(deps.db, session, rows, filters.app)).map((r) => ({
      id: r.id,
      title: r.title || r.slug,
      appSlug: r.appSlug,
      appName: r.appName,
      deletedAt: r.deletedAt!,
      onGithub: r.fileSha !== null,
      sites: r.sites,
      otherSites: r.otherSites,
    })),
    total: count?.n ?? 0,
  };
}

/**
 * Brings a deleted post back: the last version before the delete commit is committed again (as an Add), and the
 * post returns as it was. A post that was never on GitHub just returns to the list.
 */
export async function restoreDeleted(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
  options: {
    /** Called before anything is committed when the post will be on the site again. May throw to stop it. */
    onVisible?: () => void;
  } = {},
): Promise<DeleteOutcome> {
  if (!can(session, "blog.delete")) return bad(403, "forbidden", "You may not restore deleted posts.");
  if (!/^[0-9a-f-]{36}$/i.test(postId)) return bad(404, "not_found", "That was not found.");
  const [post] = await deps.db
    .select()
    .from(posts)
    .where(and(eq(posts.id, postId), isNotNull(posts.deletedAt)));
  const scope = session.member.appScope;
  if (!post || (scope !== null && !scope.includes(post.appSlug)))
    return bad(404, "not_found", "That was not found.");
  if ((await knownApps(deps.db, [post.appSlug])).length === 0) return APP_REMOVED;
  const sites = await sitesOf(deps.db, post.id);
  if (outOfReach(session, sites).length > 0) return NEEDS_ALL_SITES;
  // A website that was removed while the post was deleted no longer gets it.
  const still = await knownApps(
    deps.db,
    sites.map((s) => s.app),
  );
  const places = [{ app: post.appSlug, slug: post.slug }, ...sites.filter((s) => still.includes(s.app))];
  for (const { app, slug } of places)
    if ((await takenSlugs(deps.db, app, slug, post.id)).has(slug))
      return bad(409, "slug_taken", "Another post now uses this address. Rename or delete that post first.");
  let fileSha: string | null = post.fileSha;
  let commit: string | null = null;
  let status: PostRow["status"] = post.status;
  let frontMatter = post.frontMatter;
  if (post.fileSha !== null) {
    const connected = await postPlace(deps.db);
    if (!connected.ok) return connected;
    const { connection, site } = connected;
    try {
      const api = readerOf(deps.github, connection);
      const path = postPath(site, post.appSlug, post.slug);
      const head = await api.branchHead(connection.owner, connection.repo, connection.branch);
      const list = await api.history(connection.owner, connection.repo, path, head, HISTORY_LIMIT);
      // History of a deleted path starts with the delete commit; the file's last text is in the one before it.
      const exists = await api.getFile(connection.owner, connection.repo, path, head);
      const lastWithFile = exists ? list[0] : list[1];
      if (exists) return bad(409, "exists", "The file is already back on GitHub.");
      if (!lastWithFile)
        return bad(404, "no_version", "GitHub has no earlier version of this post to restore.");
      const text = await api.getFile(connection.owner, connection.repo, path, lastWithFile.sha);
      if (!text) return bad(404, "no_version", "GitHub has no earlier version of this post to restore.");
      const restored = parsePost(text.text, site);
      if (restored.ok) {
        status = restored.post.draft ? "hidden" : "visible";
        frontMatter = restored.frontMatter;
      }
      // A text that cannot be read as a post may be anything, so it counts as one the site shows.
      if (!restored.ok || !restored.post.draft) options.onVisible?.();
      const result = await saveFiles(deps.github, {
        action: "Add",
        title: post.title || post.slug,
        app: post.appSlug,
        coAuthor: { name: actor.name ?? "", email: actor.email ?? "" },
        detail: "Restore a deleted post",
        files: [{ path, text: text.text, expectedSha: null }],
      });
      if (!result.ok) return bad(result.status, result.code, result.message);
      commit = result.commitSha;
      fileSha = gitBlobSha(text.text);
    } catch (error) {
      if (!(error instanceof GithubError)) throw error;
      return bad(502, "github_failed", "GitHub did not answer. Nothing was changed.");
    }
  }
  const back = await deps.db.transaction(async (tx) => {
    if (!(await lockApp(tx, post.appSlug))) return false;
    if (sites.length > 0) await writeSites(tx, post.id, await heldSites(tx, post.id, sites), blogNow(deps));
    await tx
      .update(posts)
      .set({
        deletedAt: null,
        status,
        fileSha,
        frontMatter,
        lastCommitSha: commit ?? post.lastCommitSha,
        updatedAt: blogNow(deps),
      })
      .where(eq(posts.id, post.id));
    return true;
  });
  if (!back) return APP_REMOVED;
  await record(deps.db, {
    ...logFields(actor),
    action: "post.restored",
    targetType: "post",
    targetId: post.id,
    targetLabel: post.title,
    appSlug: post.appSlug,
    details: { deleted: true, commit },
  });
  return { ok: true, message: "Restored. The post is back in the list." };
}
