import { eq } from "drizzle-orm";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { members, posts, roles } from "../db/schema";
import { effectivePermissions, type GuardSession } from "../rbac/authorize";
import { effectiveScope } from "../rbac/scope";
import { getPost } from "./list";

export type Author = { id: string; name: string };

/** Who can be the author of a post of this app: active members who may write there, by name. */
export async function listAuthors(db: Pick<Db, "select">, app: string): Promise<Author[]> {
  const rows = await db
    .select({
      id: members.id,
      name: members.name,
      email: members.email,
      scope: members.appScope,
      roleScope: roles.appScope,
      permissions: roles.permissions,
    })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(eq(members.status, "active"));
  return rows
    .filter((r) => {
      const scope = effectiveScope(r.scope, r.roleScope);
      return r.permissions.includes("blog.write") && (scope === null || scope.includes(app));
    })
    .map((r) => ({ id: r.id, name: r.name.trim() || r.email }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

type Actor = { memberId: string | null; name: string | null; email: string | null; ip?: string | null };
type Outcome = { ok: true; author: Author } | { ok: false; status: number; code: string; message: string };

const bad = (status: number, code: string, message: string): Outcome => ({
  ok: false,
  status,
  code,
  message,
});

/** Gives a post to another member. That one then hears about reviews and publishing, and finds it on Home. */
export async function setAuthor(
  db: Db,
  session: GuardSession,
  actor: Actor,
  postId: string,
  memberId: string,
): Promise<Outcome> {
  if (!effectivePermissions(session).includes("blog.publish"))
    return bad(403, "forbidden", "You may not change the author of a post.");
  const post = await getPost(db, session, postId);
  if (!post) return bad(404, "not_found", "That was not found.");
  const author = (await listAuthors(db, post.appSlug)).find((a) => a.id === memberId);
  if (!author)
    return bad(422, "not_an_author", "That person may not write for this website. Choose another one.");
  if (post.authorId === author.id && post.authorName === author.name) return { ok: true, author };
  // `updatedAt` stays: the text a reviewer has on the page is still the same.
  await db.update(posts).set({ authorId: author.id, authorName: author.name }).where(eq(posts.id, post.id));
  await record(db, {
    action: "post.author_changed",
    memberId: actor.memberId,
    actorName: actor.name,
    actorEmail: actor.email,
    ip: actor.ip ?? null,
    targetType: "post",
    targetId: post.id,
    targetLabel: post.title,
    appSlug: post.appSlug,
    details: { from: post.authorName, to: author.name },
  });
  return { ok: true, author };
}
