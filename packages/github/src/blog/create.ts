import { and, eq, isNull, like, lt } from "drizzle-orm";
import { record } from "@studio/core/activity/record";
import { lockApp } from "@studio/core/apps/lock";
import type { Db } from "@studio/core/db/client";
import { apps, posts } from "@studio/core/db/schema";
import { addressFromTitle } from "@studio/core/blog/address";
import { parseDay } from "@studio/core/calendar/days";
import { todayIn } from "@studio/core/blog/time";
import { inAppScope, type GuardSession } from "@studio/core/rbac/authorize";
import { NOT_FOUND } from "@studio/core/rbac/scope";
import type { Failure } from "../deps";

/** What the blog code needs: the database, the workspace time zone and (for tests) a clock. */
export type BlogDeps = { db: Db; timeZone: string; now?: () => Date };
export const blogNow = (deps: Pick<BlogDeps, "now">): Date => (deps.now ? deps.now() : new Date());

export type BlogActor = {
  memberId: string | null;
  email: string | null;
  name: string | null;
  ip?: string | null;
};
export const actorOf = (session: GuardSession, ip?: string | null): BlogActor => ({
  memberId: session.member.id,
  email: session.member.email,
  name: session.member.name,
  ip: ip ?? null,
});
export const logFields = (actor: BlogActor) => ({
  memberId: actor.memberId,
  actorEmail: actor.email,
  actorName: actor.name,
  ip: actor.ip ?? null,
});

const bad = (status: number, code: string, message: string): Failure => ({
  ok: false,
  status,
  code,
  message,
});

/** `wanted`, or `wanted-2`, `wanted-3`... the first one no live post of the app uses. */
export async function freeSlug(db: Db, app: string, wanted: string, exceptPostId?: string): Promise<string> {
  const base = wanted || "post";
  const rows = await db
    .select({ id: posts.id, slug: posts.slug })
    .from(posts)
    .where(and(eq(posts.appSlug, app), isNull(posts.deletedAt), like(posts.slug, `${base}%`)));
  const taken = new Set(rows.filter((r) => r.id !== exceptPostId).map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base.slice(0, 60)}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** The app and date a new post gets, or why it cannot be made. The date is today when none was chosen. */
async function placeFor(
  deps: BlogDeps,
  session: GuardSession,
  input: { app: string; date?: string },
): Promise<{ ok: true; app: string; date: string } | Failure> {
  if (!inAppScope(session, input.app)) return bad(NOT_FOUND.status, "not_found", NOT_FOUND.message);
  const [app] = await deps.db.select().from(apps).where(eq(apps.slug, input.app));
  if (!app || !app.inSite || !app.blogEnabled) return bad(404, "not_found", NOT_FOUND.message);
  const date = input.date === undefined ? todayIn(deps.timeZone, blogNow(deps)) : parseDay(input.date);
  if (!date) return bad(400, "bad_date", "That is not a real date. Choose a day on the calendar.");
  return { ok: true, app: app.slug, date };
}

const authorOf = (actor: BlogActor) => ({
  authorId: actor.memberId,
  authorName: actor.name?.trim() || actor.email || "",
});

/** An empty post younger than this may still be open in another tab, so it is not handed out again. */
const UNTOUCHED_MS = 60 * 60 * 1000;

/**
 * An empty hidden post for the editor to open. Lists leave it out until something is typed (`hasBegun`), and the
 * first autosave writes it to Activity. A member's earlier empty post is used again, so they do not pile up.
 */
export async function startPost(
  deps: BlogDeps,
  session: GuardSession,
  actor: BlogActor,
  input: { app: string; /** A day chosen on the calendar (yyyy-MM-dd). */ date?: string },
): Promise<{ ok: true; id: string } | Failure> {
  const place = await placeFor(deps, session, input);
  if (!place.ok) return place;
  const now = blogNow(deps);
  const [empty] = actor.memberId
    ? await deps.db
        .select({ id: posts.id })
        .from(posts)
        .where(
          and(
            eq(posts.authorId, actor.memberId),
            eq(posts.title, ""),
            isNull(posts.autosavedAt),
            isNull(posts.fileSha),
            isNull(posts.deletedAt),
            lt(posts.createdAt, new Date(now.getTime() - UNTOUCHED_MS)),
          ),
        )
        .limit(1)
    : [];
  const values = {
    ...authorOf(actor),
    appSlug: place.app,
    slug: await freeSlug(deps.db, place.app, addressFromTitle(""), empty?.id),
    date: place.date,
    createdAt: now,
    updatedAt: now,
  };
  const id = await deps.db.transaction(async (tx) => {
    if (!(await lockApp(tx, place.app))) return null;
    const [row] = empty
      ? await tx.update(posts).set(values).where(eq(posts.id, empty.id)).returning({ id: posts.id })
      : await tx.insert(posts).values(values).returning({ id: posts.id });
    return row!.id;
  });
  return id ? { ok: true, id } : bad(404, "not_found", NOT_FOUND.message);
}

/** A new hidden post with a title. It lives only in the Studio until it is first saved to GitHub. */
export async function createPost(
  deps: BlogDeps,
  session: GuardSession,
  actor: BlogActor,
  input: {
    app: string;
    title: string;
    /** A day chosen on the calendar (yyyy-MM-dd); today when absent. */ date?: string;
  },
): Promise<{ ok: true; id: string } | Failure> {
  const place = await placeFor(deps, session, input);
  if (!place.ok) return place;
  const title = input.title.trim().replace(/\s+/g, " ").slice(0, 200);
  if (!title) return bad(422, "title_required", "Write a title first. The address is made from it.");
  const slug = await freeSlug(deps.db, place.app, addressFromTitle(title));
  const row = await deps.db.transaction(async (tx) => {
    if (!(await lockApp(tx, place.app))) return null;
    const [made] = await tx
      .insert(posts)
      .values({
        ...authorOf(actor),
        appSlug: place.app,
        slug,
        title,
        date: place.date,
        status: "hidden",
      })
      .returning({ id: posts.id });
    return made!;
  });
  if (!row) return bad(404, "not_found", NOT_FOUND.message);
  await record(deps.db, {
    ...logFields(actor),
    action: "post.created",
    targetType: "post",
    targetId: row.id,
    targetLabel: title,
    appSlug: place.app,
  });
  return { ok: true, id: row.id };
}
