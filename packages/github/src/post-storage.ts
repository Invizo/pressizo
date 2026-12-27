import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { record } from "@studio/core/activity/record";
import { editorState, fieldsOfPost } from "@studio/core/blog/draft";
import { sitesOf } from "@studio/core/blog/sites";
import type { PostRow } from "@studio/core/blog/list";
import type { Db } from "@studio/core/db/client";
import { postRevisions, posts, postVersions, repoConnection } from "@studio/core/db/schema";
import { postPath, type SiteProfile } from "@studio/core/site/profile";
import { chosenStorage, storeStorage, type PostStorage } from "@studio/core/site/storage";
import { getSiteProfile } from "@studio/core/site/store";
import { postFileOf } from "./blog/save";
import { gitBlobSha, messageOf } from "./commit";
import { fail, type Failure, type GithubActor } from "./deps";
import { writePost } from "./frontmatter";
import { lockPosts, newChangeId } from "./studio-posts";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type StorageOutcome =
  | {
      ok: true;
      storage: PostStorage;
      /** How many posts came into the Studio, or stay in it as unsaved text. */ posts: number;
    }
  | Failure;

/**
 * Changes where posts are kept, for the whole Studio.
 *
 * To the Studio: every post that is on GitHub is copied from what the Studio holds of it, and the repository is
 * disconnected. Nothing is read from or written to GitHub, so this also works when the App is gone.
 *
 * To GitHub: posts wait for a repository. What was changed in the meantime stays in the editor as unsaved text, because
 * reading the repository later would otherwise put the older text over it.
 */
export async function changePostStorage(
  db: Db,
  actor: GithubActor,
  storage: PostStorage,
  now: Date = new Date(),
): Promise<StorageOutcome> {
  return db.transaction(async (tx): Promise<StorageOutcome> => {
    await lockPosts(tx);
    const before = await chosenStorage(tx);
    if (before === storage) return { ok: true, storage, posts: 0 };
    const who = {
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip ?? null,
    };
    let count = 0;
    if (storage === "studio") {
      const [connection] = await tx.delete(repoConnection).returning();
      if (connection)
        await record(tx, {
          ...who,
          action: "github.disconnected",
          targetType: "repository",
          targetLabel: `${connection.owner}/${connection.repo}`,
        });
      await storeStorage(tx, storage, actor.memberId);
      const site = await getSiteProfile(tx);
      if (!site) return fail(500, "no_place", "The Studio could not prepare its own storage.");
      count = await takeOver(tx, site, now);
    } else {
      if (before === "studio") count = await letGo(tx, now);
      await storeStorage(tx, storage, actor.memberId);
    }
    await record(tx, {
      ...who,
      action: "posts.storage_changed",
      targetType: "posts",
      targetLabel: storage === "studio" ? "This Studio" : "GitHub",
      details: { storage, posts: count },
    });
    return { ok: true, storage, posts: count };
  });
}

/** Writes the present version of every post that was a file in the repository. Older versions stay there. */
async function takeOver(tx: Tx, site: SiteProfile, now: Date): Promise<number> {
  const rows = await tx
    .select()
    .from(posts)
    .where(isNotNull(posts.fileSha))
    // Deleted posts first: an address may have been used again by a post that is still there.
    .orderBy(sql`${posts.deletedAt} asc nulls last`, posts.createdAt);
  for (const post of rows) {
    const file = postFileOf(fieldsOfPost({ ...post, sites: [] }), post.body, post.status);
    let written = writePost(file, site, post.frontMatter);
    // Frontmatter that cannot be changed in place is written new: the Studio is the only reader now.
    if (!written.ok) written = writePost(file, { ...site, keepUnknown: false }, null);
    if (!written.ok) throw new Error(`Post ${post.id} could not be written: ${written.reason}`);
    const path = postPath(site, post.appSlug, post.slug);
    const sha = gitBlobSha(written.text);
    const version = {
      path,
      authorName: post.authorName,
      message: messageOf({ action: "Add", title: post.title || post.slug, app: post.appSlug }),
      takenOver: true,
    };
    const changeId = newChangeId();
    await tx.insert(postVersions).values({ ...version, sha, text: written.text, changeId, at: now });
    if (post.deletedAt)
      await tx.insert(postVersions).values({
        ...version,
        sha: null,
        text: null,
        changeId: newChangeId(),
        message: messageOf({ action: "Delete", title: post.title || post.slug, app: post.appSlug }),
        at: post.deletedAt,
      });
    await tx
      .update(posts)
      .set({ fileSha: sha, frontMatter: written.frontMatter, lastCommitSha: changeId })
      .where(eq(posts.id, post.id));
  }
  await pickUpAgain(tx, site, now);
  return rows.filter((r) => !r.deletedAt).length;
}

/**
 * When posts were kept here before: a post that never reached GitHub goes on from its last version, and a version that
 * no post belongs to any more ends, so its address is free. Without this the next save would look like a conflict.
 */
async function pickUpAgain(tx: Tx, site: SiteProfile, now: Date): Promise<void> {
  const last = await tx
    .selectDistinctOn([postVersions.path], {
      path: postVersions.path,
      sha: postVersions.sha,
      changeId: postVersions.changeId,
    })
    .from(postVersions)
    .orderBy(postVersions.path, desc(postVersions.id));
  const open = new Map(
    last.flatMap((v) => (v.sha === null ? [] : [[v.path, { ...v, sha: v.sha }] as const])),
  );
  const live = await tx
    .select({ id: posts.id, app: posts.appSlug, slug: posts.slug, fileSha: posts.fileSha })
    .from(posts)
    .where(isNull(posts.deletedAt))
    // A post that has a file is the owner of its address.
    .orderBy(sql`${posts.fileSha} is null`, posts.createdAt);
  for (const post of live) {
    const path = postPath(site, post.app, post.slug);
    const version = open.get(path);
    if (!version) continue;
    open.delete(path);
    if (post.fileSha === null)
      await tx
        .update(posts)
        .set({ fileSha: version.sha, lastCommitSha: version.changeId })
        .where(eq(posts.id, post.id));
  }
  if (open.size === 0) return;
  await tx.insert(postVersions).values(
    [...open.keys()].map((path) => ({
      path,
      sha: null,
      text: null,
      changeId: newChangeId(),
      message: "The post is no longer here",
      takenOver: true,
      at: now,
    })),
  );
}

/** Posts leave the Studio's storage and wait for a repository. Their versions stay in the database. */
async function letGo(tx: Tx, now: Date): Promise<number> {
  const site = await getSiteProfile(tx);
  const rows = await tx.select().from(posts).where(isNotNull(posts.fileSha));
  let changed = 0;
  for (const post of rows) {
    const keep = post.deletedAt === null && (!site || !(await isAsTakenOver(tx, site, post)));
    if (keep) changed++;
    const state = editorState({ ...post, sites: await sitesOf(tx, post.id) });
    await tx
      .update(posts)
      .set({
        fileSha: null,
        lastCommitSha: null,
        // Not on GitHub, so not on the site. A file there that says otherwise makes it visible again.
        ...(post.status === "visible" ? { status: "hidden" as const } : {}),
        ...(keep
          ? {
              draftBody: state.body,
              draftFields: state.fields,
              autosavedAt: post.autosavedAt ?? now,
            }
          : {}),
        updatedAt: now,
      })
      .where(eq(posts.id, post.id));
  }
  // The history that is shown when GitHub does not answer must not name versions GitHub never had.
  await tx
    .delete(postRevisions)
    .where(inArray(postRevisions.commitSha, tx.select({ id: postVersions.changeId }).from(postVersions)));
  return changed;
}

/** Whether nobody saved the post since it came from GitHub. */
async function isAsTakenOver(tx: Tx, site: SiteProfile, post: Omit<PostRow, "sites">): Promise<boolean> {
  const [last] = await tx
    .select({ sha: postVersions.sha })
    .from(postVersions)
    .where(
      and(eq(postVersions.path, postPath(site, post.appSlug, post.slug)), eq(postVersions.takenOver, true)),
    )
    .orderBy(desc(postVersions.id))
    .limit(1);
  return last?.sha === post.fileSha;
}

/** How many posts a change to the Studio would bring over. */
export async function countPostsOnGithub(db: Pick<Db, "select">): Promise<number> {
  const rows = await db
    .select({ id: posts.id })
    .from(posts)
    .where(and(isNotNull(posts.fileSha), isNull(posts.deletedAt)));
  return rows.length;
}
