import { and, count, eq, gt, inArray, isNull, lte, not, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { record } from "../activity/record";
import { hasBegun } from "../blog/list";
import type { Db } from "../db/client";
import {
  apps,
  appTerms,
  autopilotRules,
  ideas,
  media,
  posts,
  postSites,
  projects,
  socialAccountApps,
  websiteKeys,
  writingSkills,
} from "../db/schema";
import { keptInStudio } from "../site/storage";
import { keyWorks } from "../website/keys";
import type { Holding } from "./holdings";
import type { SwitchActor } from "./switches";

/** An empty post older than this is left over from an editor that was closed. */
export const OPENED_MS = 60 * 60 * 1000;

/** What each of these apps holds, in the order of HOLDINGS and without zeros. Apps that hold nothing are absent. */
export async function appHoldings(
  db: Pick<Db, "select">,
  slugs: readonly string[],
  now: Date,
): Promise<Map<string, Holding[]>> {
  if (slugs.length === 0) return new Map();
  const live = and(isNull(posts.deletedAt), hasBegun);
  const opened = and(
    isNull(posts.deletedAt),
    not(hasBegun),
    gt(posts.createdAt, new Date(now.getTime() - OPENED_MS)),
  );
  const parts: [Holding["kind"], PgTable, PgColumn, SQL | undefined][] = [
    ["posts", posts, posts.appSlug, live],
    ["opened", posts, posts.appSlug, opened],
    ["files", media, media.appSlug, isNull(media.deletedAt)],
    ["ideas", ideas, ideas.appSlug, undefined],
    ["skills", writingSkills, writingSkills.appSlug, undefined],
    ["accounts", socialAccountApps, socialAccountApps.appSlug, undefined],
    ["keys", websiteKeys, websiteKeys.appSlug, keyWorks(now)],
    ["projects", projects, projects.appSlug, undefined],
  ];
  const held = new Map<string, Holding[]>();
  for (const [kind, table, app, where] of parts) {
    const rows = await db
      .select({ app, n: count() })
      .from(table)
      .where(and(inArray(app, [...slugs]), where))
      .groupBy(app);
    for (const row of rows)
      held.set(row.app as string, [...(held.get(row.app as string) ?? []), { kind, count: row.n }]);
  }
  // A post counts for every website it is on.
  const also = await db
    .select({ app: postSites.appSlug, n: count() })
    .from(postSites)
    .innerJoin(posts, eq(posts.id, postSites.postId))
    .where(and(inArray(postSites.appSlug, [...slugs]), isNull(posts.deletedAt)))
    .groupBy(postSites.appSlug);
  for (const { app, n } of also) {
    const [first, ...rest] = held.get(app) ?? [];
    held.set(
      app,
      first?.kind === "posts"
        ? [{ kind: "posts", count: first.count + n }, ...rest]
        : [{ kind: "posts", count: n }, ...(first ? [first, ...rest] : [])],
    );
  }
  return held;
}

export type RemoveAppResult =
  | { ok: true; name: string }
  | { ok: false; status: 404 | 409; code: string; message: string; holds?: Holding[] };

/**
 * Takes an app that holds nothing out of the Studio. Its row stays, because Activity, deleted posts and members' limits
 * name it; adding the app again brings it back. The caller has passed the guard for "workspace.apps" with this app.
 */
export async function removeApp(
  db: Db,
  actor: SwitchActor,
  slug: string,
  now = new Date(),
): Promise<RemoveAppResult> {
  return db.transaction(async (tx) => {
    // Whoever creates something for the app holds this row too (`lockApp`), so nothing is added after the count.
    const [app] = await tx.select().from(apps).where(eq(apps.slug, slug)).for("update");
    if (!app || app.removedAt)
      return {
        ok: false,
        status: 404,
        code: "not_found",
        message: "That app is not in the Studio.",
      } as const;
    if (app.inSite && !(await keptInStudio(tx)))
      return {
        ok: false,
        status: 409,
        code: "app_from_site",
        message: `${app.name} comes from your repository. Take it out there, then refresh the apps.`,
      } as const;
    const holds = (await appHoldings(tx, [slug], now)).get(slug);
    if (holds)
      return {
        ok: false,
        status: 409,
        code: "app_in_use",
        message: `${app.name} still holds something. Move or delete it first, so nothing gets lost.`,
        holds,
      } as const;
    await tx.delete(appTerms).where(eq(appTerms.appSlug, slug));
    await tx.delete(autopilotRules).where(eq(autopilotRules.appSlug, slug));
    await tx
      .update(posts)
      .set({ deletedAt: now })
      .where(
        and(
          eq(posts.appSlug, slug),
          isNull(posts.deletedAt),
          not(hasBegun),
          lte(posts.createdAt, new Date(now.getTime() - OPENED_MS)),
        ),
      );
    await tx
      .update(apps)
      .set({ removedAt: now, inSite: false, blogEnabled: false, socialEnabled: false, updatedAt: now })
      .where(eq(apps.slug, slug));
    await record(tx, {
      action: "app.removed",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip ?? null,
      appSlug: slug,
      targetType: "app",
      targetLabel: app.name,
    });
    return { ok: true, name: app.name } as const;
  });
}
