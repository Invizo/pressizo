import { eq } from "drizzle-orm";
import { record } from "@studio/core/activity/record";
import { checkPost } from "@studio/core/blog/check-db";
import type { Problem } from "@studio/core/blog/checks";
import {
  editorState,
  fieldsOfPost,
  LOCKED_FOR_REVIEW,
  lockedForReview,
  type PostFields,
} from "@studio/core/blog/draft";
import { getPost, type PostRow } from "@studio/core/blog/list";
import {
  cleanSites,
  NEEDS_ALL_SITES,
  outOfReach,
  sameSites,
  suggestSlug,
  writeSites,
  type PostSite,
} from "@studio/core/blog/sites";
import { updatedDate } from "@studio/core/blog/updated";
import { lockApp } from "@studio/core/apps/lock";
import { postRevisions, posts } from "@studio/core/db/schema";
import { blogFileName } from "@studio/core/media/names";
import type { ObjectStore } from "@studio/core/media/storage";
import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";
import { imagePath, postPath } from "@studio/core/site/profile";
import { GithubError } from "../api";
import { saveFiles, type SaveFile } from "../commit";
import type { Failure, PostGithub } from "../deps";
import { columnsOf, frontMatterOf, parsePost, writePost, type PostFile } from "../frontmatter";
import { postPlace, readerOf, type ConnectedSite } from "../site";
import { blogNow, logFields, type BlogActor, type BlogDeps } from "./create";

/** What saving to GitHub needs: the database and time zone, the GitHub client and the media storage. */
export type PostDeps = BlogDeps & { github: PostGithub; store: Pick<ObjectStore, "get"> };

const bad = (status: number, code: string, message: string): Failure => ({
  ok: false,
  status,
  code,
  message,
});

export type PostConflict = {
  /** What GitHub has now; null when the file was deleted there. */
  theirs: { text: string; sha: string } | null;
  /** The member's own text, as it would have been written. */
  mine: string;
};

export type SaveOutcome =
  | { ok: true; commitSha: string | null; unchanged: boolean; fileSha: string | null }
  | (Failure & { problems?: Problem[]; conflict?: PostConflict });

/** What the file of a post says: it is a draft on the site until it is visible. */
export const postFileOf = (fields: PostFields, body: string, status: PostRow["status"]): PostFile => ({
  title: fields.title,
  description: fields.description,
  date: fields.date,
  draft: status !== "visible",
  ...(fields.cover.trim() ? { cover: fields.cover.trim(), coverAlt: fields.coverAlt } : {}),
  tags: fields.tags,
  seoTitle: fields.seoTitle,
  canonicalUrl: fields.canonicalUrl,
  body,
});

/**
 * What stands above the text on GitHub, for a site whose other fields have to stay. It is read again when the Studio
 * has not kept it (posts from before it did), and when the member writes over a version it has not read.
 */
export async function frontMatterBefore(
  deps: Pick<PostDeps, "github">,
  { connection, site }: ConnectedSite,
  post: Pick<PostRow, "appSlug" | "slug" | "fileSha" | "frontMatter">,
  theirsSha?: string | null,
): Promise<string | null> {
  if (!site.keepUnknown) return null;
  if (theirsSha === null || (theirsSha === undefined && post.frontMatter !== null)) return post.frontMatter;
  if (theirsSha === undefined && post.fileSha === null) return null;
  const api = readerOf(deps.github, connection);
  const head = await api.branchHead(connection.owner, connection.repo, connection.branch);
  const path = postPath(site, post.appSlug, post.slug);
  const file = await api.getFile(connection.owner, connection.repo, path, head);
  return (file && frontMatterOf(file.text)) ?? post.frontMatter;
}

export type SaveOptions = {
  /** After a conflict: write the member's text over GitHub's version `theirsSha` (null: the file is gone from GitHub). */
  overwrite?: { theirsSha: string | null };
  /** A commit of this post that is not a text change, such as making it visible. Overrides the stored status for `draft`. */
  statusForFile?: PostRow["status"];
  /** Commit the saved text, not the editor's unsaved autosave (and leave that autosave alone). The worker uses this. */
  ignoreDraft?: boolean;
  /** The member says the change is not worth a new updated date (blog/updated.ts). */
  minorEdit?: boolean;
  /** Columns to set in the same update that records the commit (status, scheduled time and so on). */
  also?: Partial<typeof posts.$inferInsert>;
  /** Who is named as co-author on the commit when it is not the acting member (the worker publishing for a member). */
  coAuthor?: { name: string; email: string };
};

/** Holds the websites until the end of the transaction. One that was removed meanwhile is left out. */
export async function heldSites(tx: Pick<PostDeps["db"], "select">, postId: string, sites: PostSite[]) {
  const held: PostSite[] = [];
  // Always in the same order, so two saves do not wait for each other.
  for (const s of cleanSites(sites, []))
    if (await lockApp(tx, s.app)) held.push({ ...s, slug: await suggestSlug(tx, s.app, s.slug, postId) });
  return held;
}

/**
 * Checks the post against the site's rules and commits it, with its images, as one commit. The text comes from
 * the editor's autosave (or the saved post). Nothing is written if a check fails or GitHub holds a newer
 * version of the file; in that case the member's text stays in the editor untouched.
 */
export async function savePost(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
  options: SaveOptions = {},
): Promise<SaveOutcome> {
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  const status = options.statusForFile ?? post.status;
  if (
    (post.status === "visible" || post.status === "scheduled") &&
    !effectivePermissions(session).includes("blog.publish")
  ) {
    return bad(
      403,
      "forbidden",
      "This post is already on its way to the site. Changing it needs the permission to publish posts.",
    );
  }
  if (lockedForReview(session, post.status)) return LOCKED_FOR_REVIEW;
  const connected = await postPlace(deps.db);
  if (!connected.ok) return connected;
  const { site } = connected;
  const state = options.ignoreDraft ? { fields: fieldsOfPost(post), body: post.body } : editorState(post);
  const { fields, body } = state;
  // A website sees a change when the post is there already, or when it goes there with this save.
  const live = (s?: string | null) => s === "visible" || s === "scheduled";
  if (
    (live(post.status) || live(status) || live(options.also?.status)) &&
    outOfReach(session, [...post.sites, ...fields.sites]).length > 0
  )
    return NEEDS_ALL_SITES;

  const { problems, images } = await checkPost(deps.db, {
    postId,
    app: post.appSlug,
    fields,
    body,
    site,
    saved: post,
    scope: session.member.appScope,
  });
  if (problems.length > 0)
    return { ...bad(422, "checks_failed", "The post does not meet the site's rules yet."), problems };

  let before: string | null;
  try {
    before = await frontMatterBefore(deps, connected, post, options.overwrite?.theirsSha);
  } catch (error) {
    if (!(error instanceof GithubError)) throw error;
    return bad(502, "github_failed", "GitHub did not answer. Nothing was changed.");
  }
  const written = writePost(postFileOf(fields, body, status), site, before);
  if (!written.ok) return bad(422, "file_unusual", written.reason);
  const { text } = written;
  const oldPath = post.fileSha !== null ? postPath(site, post.appSlug, post.slug) : null;
  const newPath = postPath(site, post.appSlug, fields.slug);
  const renamed = oldPath !== null && oldPath !== newPath;

  const files: SaveFile[] = [];
  if (renamed) {
    files.push({
      path: oldPath!,
      delete: true,
      expectedSha: options.overwrite ? options.overwrite.theirsSha : post.fileSha,
    });
    files.push({ path: newPath, text, expectedSha: null });
  } else {
    const expected = options.overwrite ? options.overwrite.theirsSha : post.fileSha;
    files.push({ path: newPath, text, expectedSha: expected });
  }
  // Kept in the Studio, the pictures already are where they belong: in the file library.
  for (const [, row] of site.inStudio ? [] : images) {
    files.push({
      path: imagePath(site, post.appSlug, blogFileName(row)),
      bytes: await deps.store.get(row.storageKey),
    });
  }

  const result = await saveFiles(deps.github, {
    action: post.fileSha === null ? "Add" : "Update",
    title: fields.title,
    app: post.appSlug,
    coAuthor: options.coAuthor ?? { name: actor.name ?? "", email: actor.email ?? "" },
    files,
  });
  if (!result.ok) {
    if (result.code === "conflict" && "conflict" in result) {
      return {
        ok: false,
        status: 409,
        code: "conflict",
        message: result.message,
        conflict: { theirs: result.conflict.theirs, mine: text },
      };
    }
    return bad(result.status, result.code, result.message);
  }
  const fileSha = result.files.find((f) => f.path === newPath)?.sha ?? null;
  const now = blogNow(deps);
  const besideFile = {
    category: fields.category || null,
    focusKeyword: fields.focusKeyword.trim() || null,
    schemaMarkup: fields.schemaMarkup.trim() || null,
    showContents: fields.showContents,
  };
  const sitesChanged = !sameSites(fields.sites, post.sites);
  const unchanged =
    result.unchanged &&
    !sitesChanged &&
    (Object.keys(besideFile) as (keyof typeof besideFile)[]).every((k) => besideFile[k] === post[k]);
  const content = {
    title: fields.title.trim(),
    description: fields.description.trim(),
    cover: fields.cover.trim() || null,
    coverAlt: fields.cover.trim() ? fields.coverAlt.trim() || null : null,
    body,
  };
  await deps.db.transaction(async (tx) => {
    if (sitesChanged) await writeSites(tx, post.id, await heldSites(tx, post.id, fields.sites), now);
    await tx
      .update(posts)
      .set({
        slug: fields.slug,
        ...content,
        date: fields.date,
        seoTitle: fields.seoTitle.trim() || null,
        canonicalUrl: fields.canonicalUrl.trim() || null,
        ...besideFile,
        tags: fields.tags,
        frontMatter: written.frontMatter,
        fileSha,
        lastCommitSha: result.commitSha ?? post.lastCommitSha,
        lastError: null,
        ...(options.ignoreDraft ? {} : { draftBody: null, draftFields: null, autosavedAt: null }),
        ...updatedDate(
          post,
          { ...content, status: options.also?.status ?? post.status },
          now,
          options.minorEdit,
        ),
        updatedAt: now,
        ...options.also,
      })
      .where(eq(posts.id, post.id));
  });
  if (result.commitSha) {
    await deps.db
      .insert(postRevisions)
      .values({
        postId: post.id,
        commitSha: result.commitSha,
        message: `${post.fileSha === null ? "Add" : "Update"} post "${fields.title.trim().slice(0, 60)}" (${post.appSlug})`,
        authorName: actor.name?.trim() || actor.email || "",
        authorEmail: actor.email,
        committedAt: now,
      })
      .onConflictDoNothing();
  }
  await record(deps.db, {
    ...logFields(actor),
    action: "post.saved",
    targetType: "post",
    targetId: post.id,
    targetLabel: fields.title.trim(),
    appSlug: post.appSlug,
    details: {
      commit: result.commitSha,
      unchanged,
      ...(sitesChanged ? { websites: [post.appSlug, ...fields.sites.map((s) => s.app)] } : {}),
    },
  });
  return { ok: true, commitSha: result.commitSha, unchanged, fileSha };
}

/**
 * After a conflict, the member chose GitHub's version: read the file again from the branch (never trust text
 * sent by the browser), take its fields and text, and drop the editor's unsaved draft.
 */
export async function takeGithubVersion(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
): Promise<{ ok: true } | Failure> {
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  if (lockedForReview(session, post.status)) return LOCKED_FOR_REVIEW;
  if (post.status !== "hidden" && outOfReach(session, post.sites).length > 0) return NEEDS_ALL_SITES;
  const connected = await postPlace(deps.db);
  if (!connected.ok) return connected;
  const { connection, site } = connected;
  const api = readerOf(deps.github, connection);
  try {
    const head = await api.branchHead(connection.owner, connection.repo, connection.branch);
    const file = await api.getFile(
      connection.owner,
      connection.repo,
      postPath(site, post.appSlug, post.slug),
      head,
    );
    if (!file)
      return bad(
        404,
        "gone",
        site.inStudio
          ? "The post is no longer saved here. Keep your version to add it again."
          : "GitHub no longer has this file. Keep your version to add it again.",
      );
    const parsed = parsePost(file.text, site);
    if (!parsed.ok) return bad(422, "unreadable", parsed.errors.join(" "));
    const taken = columnsOf(parsed);
    const now = blogNow(deps);
    await deps.db
      .update(posts)
      .set({
        ...taken,
        fileSha: file.sha,
        draftBody: null,
        draftFields: null,
        autosavedAt: null,
        ...updatedDate(post, { ...taken, status: post.status }, now),
        updatedAt: now,
      })
      .where(eq(posts.id, post.id));
    await record(deps.db, {
      ...logFields(actor),
      action: "post.took_github_version",
      targetType: "post",
      targetId: post.id,
      targetLabel: parsed.post.title,
      appSlug: post.appSlug,
    });
    return { ok: true };
  } catch {
    return bad(502, "github_failed", "GitHub did not answer. Nothing was changed.");
  }
}
