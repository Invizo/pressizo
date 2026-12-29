import { eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { socialAccountApps, socialDeliveries, socialPosts } from "../db/schema";
import type { GuardSession } from "./authorize";
import type { Permission } from "./permissions";

/** Any of these opens social posts. */
export const SOCIAL_READERS = [
  "social.draft",
  "social.schedule",
  "social.approve",
  "social.accounts",
] as const satisfies readonly Permission[];

/**
 * Which of these social posts the member may open. The same rule as `loadVisiblePost` in packages/networks: every
 * account is linked to one of the member's apps, and a post without an account is its author's.
 */
export async function openSocialPosts(
  db: Pick<Db, "select">,
  session: GuardSession,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const scope = session.member.appScope;
  if (scope === null) return new Set(ids);
  const [authors, links] = await Promise.all([
    db
      .select({ id: socialPosts.id, authorId: socialPosts.authorId })
      .from(socialPosts)
      .where(inArray(socialPosts.id, [...ids])),
    db
      .select({
        postId: socialDeliveries.socialPostId,
        accountId: socialDeliveries.accountId,
        app: socialAccountApps.appSlug,
      })
      .from(socialDeliveries)
      .leftJoin(socialAccountApps, eq(socialAccountApps.accountId, socialDeliveries.accountId))
      .where(inArray(socialDeliveries.socialPostId, [...ids])),
  ]);
  const open = new Set<string>();
  for (const { id, authorId } of authors) {
    const own = links.filter((l) => l.postId === id);
    const reached = new Set(own.filter((l) => l.app && scope.includes(l.app)).map((l) => l.accountId));
    if (own.length === 0 ? authorId === session.member.id : own.every((l) => reached.has(l.accountId)))
      open.add(id);
  }
  return open;
}
