import { hasBegun } from "@studio/core/blog/list";
import { posts, socialDeliveries, socialPosts } from "@studio/core/db/schema";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { scopeCondition } from "@studio/core/rbac/scope";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { listAccounts } from "../accounts/accounts";
import type { PublishDeps } from "../publishing/types";

export type OwnItem = { kind: "blog" | "social"; id: string; title: string; status: string; href: string };

const LIMIT = 10;

/**
 * The member's own work that is still moving (drafts, posts waiting for approval, scheduled posts). This is all
 * Home shows besides the attention list to a member without "view analytics". Only items they wrote, inside
 * their app scope.
 */
export async function ownItems(deps: PublishDeps, session: GuardSession): Promise<OwnItem[]> {
  const db = deps.media.db;
  const items: (OwnItem & { at: Date })[] = [];
  const blog = await db
    .select()
    .from(posts)
    .where(
      and(
        isNull(posts.deletedAt),
        hasBegun,
        eq(posts.authorId, session.member.id),
        inArray(posts.status, ["hidden", "in_review", "scheduled"]),
        scopeCondition(session, posts.appSlug),
      ),
    )
    .orderBy(desc(posts.updatedAt))
    .limit(LIMIT);
  for (const p of blog)
    items.push({
      kind: "blog",
      id: p.id,
      title: p.title || p.slug,
      status: p.status,
      href: `/posts/${p.id}`,
      at: p.updatedAt,
    });

  const social = await db
    .select()
    .from(socialPosts)
    .where(
      and(
        eq(socialPosts.authorId, session.member.id),
        inArray(socialPosts.status, ["draft", "waiting_approval", "queued"]),
      ),
    )
    .orderBy(desc(socialPosts.updatedAt))
    .limit(LIMIT);
  if (social.length > 0) {
    const visible = new Set((await listAccounts(deps.accounts, session.member.appScope)).map((a) => a.id));
    const rows = await db
      .select({ postId: socialDeliveries.socialPostId, accountId: socialDeliveries.accountId })
      .from(socialDeliveries)
      .where(
        inArray(
          socialDeliveries.socialPostId,
          social.map((p) => p.id),
        ),
      );
    for (const p of social) {
      const accounts = rows.filter((r) => r.postId === p.id).map((r) => r.accountId);
      if (session.member.appScope !== null && accounts.some((a) => !visible.has(a))) continue;
      items.push({
        kind: "social",
        id: p.id,
        title: p.mainText.replace(/\s+/g, " ").trim().slice(0, 80),
        status: p.status,
        href: p.status === "draft" ? `/compose?post=${p.id}` : "/queue",
        at: p.updatedAt,
      });
    }
  }
  return items
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, LIMIT)
    .map(({ at: _at, ...rest }) => (void _at, rest));
}
