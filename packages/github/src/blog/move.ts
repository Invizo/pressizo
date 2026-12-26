import { and, eq, inArray } from "drizzle-orm";
import { record } from "@studio/core/activity/record";
import { lockApp } from "@studio/core/apps/lock";
import { resolveBlogImages, suggestSlug } from "@studio/core/blog/check-db";
import { extractImages } from "@studio/core/blog/checks";
import { fieldsOfPost, LOCKED_FOR_REVIEW, lockedForReview, type PostFields } from "@studio/core/blog/draft";
import { getPost, listBlogApps } from "@studio/core/blog/list";
import { ideas, media, postRevisions, posts } from "@studio/core/db/schema";
import { blogFileName } from "@studio/core/media/names";
import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";
import { imagePath, imageUrl, postPath } from "@studio/core/site/profile";
import { saveFiles, type SaveFile } from "../commit";
import type { Failure } from "../deps";
import { GithubError } from "../api";
import { writePost } from "../frontmatter";
import { postPlace } from "../site";
import { blogNow, logFields, type BlogActor } from "./create";
import { frontMatterBefore, postFileOf, type PostDeps } from "./save";

const bad = (status: number, code: string, message: string): Failure => ({
  ok: false,
  status,
  code,
  message,
});

export type MoveOutcome = { ok: true; commitSha: string | null; slug: string } | Failure;

/**
 * Moves a post that is on GitHub to another app, as one commit: the old file goes, the new one and the pictures it
 * names are added under the new app. The saved text moves; an unsaved draft stays a draft.
 */
export async function movePost(
  deps: PostDeps,
  session: GuardSession,
  actor: BlogActor,
  postId: string,
  target: string,
): Promise<MoveOutcome> {
  const perms = effectivePermissions(session);
  if (!perms.includes("blog.write")) return bad(403, "forbidden", "You may not edit posts.");
  const post = await getPost(deps.db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  if ((post.status === "visible" || post.status === "scheduled") && !perms.includes("blog.publish")) {
    return bad(403, "forbidden", "Moving this post needs the permission to make posts visible.");
  }
  if (lockedForReview(session, post.status)) return LOCKED_FOR_REVIEW;
  if (post.fileSha === null || target === post.appSlug)
    return bad(409, "nothing_to_move", "There is nothing to move. Reload the page.");
  const open = await listBlogApps(deps.db, session.member.appScope);
  if (!open.some((a) => a.slug === target)) return bad(404, "not_found", "That app was not found.");

  const connected = await postPlace(deps.db);
  if (!connected.ok) return connected;
  const { site } = connected;
  const from = post.appSlug;
  const slug = await suggestSlug(deps.db, target, post.slug, post.id);
  const fields = fieldsOfPost(post);
  const draft = post.draftFields as Partial<PostFields> | null;

  // Pictures of the old app that the post names become shared files, so the new app's post can use them.
  const named = [
    ...extractImages(fields, post.body),
    ...extractImages({ ...fields, ...draft }, post.draftBody ?? ""),
  ].map((r) => r.src);
  const images = await resolveBlogImages(deps.db, site, from, named);
  // Only the addresses of those pictures change. A link to another post starts the same way and has to stay.
  const moved = (s: string) =>
    [...images].reduce(
      (out, [src, row]) => out.replaceAll(src, imageUrl(site, target, blogFileName(row))),
      s,
    );

  let before: string | null;
  try {
    before = await frontMatterBefore(deps, connected, post);
  } catch (error) {
    if (!(error instanceof GithubError)) throw error;
    return bad(502, "github_failed", "GitHub did not answer. Nothing was moved.");
  }
  const written = writePost(
    postFileOf({ ...fields, slug, cover: moved(fields.cover) }, moved(post.body), post.status),
    site,
    before,
  );
  if (!written.ok) return bad(422, "file_unusual", written.reason);
  const newPath = postPath(site, target, slug);
  const files: SaveFile[] = [
    { path: postPath(site, from, post.slug), delete: true, expectedSha: post.fileSha },
    { path: newPath, text: written.text, expectedSha: null },
  ];
  for (const row of images.values()) {
    files.push({
      path: imagePath(site, target, blogFileName(row)),
      bytes: await deps.store.get(row.storageKey),
    });
  }
  const result = await saveFiles(deps.github, {
    action: "Update",
    title: post.title || post.slug,
    app: target,
    coAuthor: { name: actor.name ?? "", email: actor.email ?? "" },
    files,
  });
  if (!result.ok) {
    if (result.code === "conflict") {
      return bad(
        409,
        "conflict",
        site.inStudio
          ? "Someone saved this post a moment ago. Nothing was moved. Reload the page and try again."
          : "GitHub has a different version of this post, or a file already stands where it would go. Nothing was moved.",
      );
    }
    return bad(result.status, result.code, result.message);
  }

  const now = blogNow(deps);
  const isMoved = await deps.db.transaction(async (tx) => {
    if (!(await lockApp(tx, target))) return false;
    const ids = [...images.values()].map((r) => r.id);
    if (ids.length > 0)
      await tx
        .update(media)
        .set({ appSlug: null })
        .where(and(inArray(media.id, ids), eq(media.appSlug, from)));
    await tx
      .update(posts)
      .set({
        appSlug: target,
        slug,
        body: moved(post.body),
        cover: post.cover ? moved(post.cover) : null,
        draftBody: post.draftBody === null ? null : moved(post.draftBody),
        draftFields: draft
          ? {
              ...draft,
              ...(draft.slug === post.slug ? { slug } : {}),
              ...(draft.cover ? { cover: moved(draft.cover) } : {}),
            }
          : null,
        fileSha: result.files.find((f) => f.path === newPath)?.sha ?? null,
        frontMatter: written.frontMatter,
        lastCommitSha: result.commitSha ?? post.lastCommitSha,
        lastError: null,
        updatedAt: now,
      })
      .where(eq(posts.id, post.id));
    await tx.update(ideas).set({ appSlug: target, updatedAt: now }).where(eq(ideas.postId, post.id));
    if (result.commitSha) {
      await tx
        .insert(postRevisions)
        .values({
          postId: post.id,
          commitSha: result.commitSha,
          message: `Move post "${post.title.slice(0, 60)}" (${from} to ${target})`,
          authorName: actor.name?.trim() || actor.email || "",
          authorEmail: actor.email,
          committedAt: now,
        })
        .onConflictDoNothing();
    }
    return true;
  });
  if (!isMoved) return bad(404, "not_found", "That app was not found.");
  await record(deps.db, {
    ...logFields(actor),
    action: "post.moved",
    targetType: "post",
    targetId: post.id,
    targetLabel: post.title,
    appSlug: target,
    details: { from, commit: result.commitSha },
  });
  return { ok: true, commitSha: result.commitSha, slug };
}
