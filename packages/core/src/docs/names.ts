import { and, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { docs, media, members, posts, socialPosts } from "../db/schema";
import { PLAN_PERMISSIONS } from "../plan/access";
import { ideaPlainText } from "../plan/idea-text";
import { listIdeas } from "../plan/ideas";
import { linkedPosts } from "../plan/linked";
import { ideaStage, type Stage } from "../plan/stage";
import { effectivePermissions, inAppScope, type GuardSession } from "../rbac/authorize";
import { openSocialPosts, SOCIAL_READERS } from "../rbac/social-posts";
import { readableDocs } from "./access";
import { ideaKey, type DocRefs, type IdeaFilterRef } from "./schema";

/**
 * What stands behind the numbers in a doc, for one member and as it is now (design.md, D17). A title the member may
 * not see never leaves the server. "gone" is also the answer for a doc somebody keeps for themselves.
 */
export type Gone = { state: "gone" };
export type NotAllowed = { state: "not_allowed" };
export type PersonName = { state: "ok"; name: string };
export type DocName = { state: "ok"; title: string };
export type BlogName = {
  state: "ok";
  title: string;
  status: (typeof posts.$inferSelect)["status"];
  app: string;
  scheduledAt: string | null;
};
export type SocialName = {
  state: "ok";
  title: string;
  status: (typeof socialPosts.$inferSelect)["status"];
  scheduledAt: string | null;
};
export type PictureName = { state: "ok"; width: number | null; height: number | null; description: string };
export type IdeaName = {
  id: string;
  text: string;
  stage: Stage;
  plannedOn: string | null;
  plannedExact: boolean;
};
export type IdeasName = { state: "ok"; ideas: IdeaName[]; more: number };

export type DocNames = {
  people: Record<string, PersonName | Gone>;
  docs: Record<string, DocName | Gone>;
  blog: Record<string, BlogName | Gone | NotAllowed>;
  social: Record<string, SocialName | Gone | NotAllowed>;
  media: Record<string, PictureName | Gone | NotAllowed>;
  ideas: Record<string, IdeasName | NotAllowed>;
};

const GONE: Gone = { state: "gone" };
const NOT_ALLOWED: NotAllowed = { state: "not_allowed" };
const IDEAS_SHOWN = 50;

type Read = Pick<Db, "select">;
const may = (session: GuardSession, ...anyOf: string[]) =>
  anyOf.some((p) => effectivePermissions(session).includes(p));

export async function docNames(db: Db, session: GuardSession, refs: DocRefs): Promise<DocNames> {
  const [people, linked, blog, social, pictures, ideas] = await Promise.all([
    peopleNames(db, refs.people),
    // A table is a doc, and its title is asked for like one.
    docTitles(db, session, [...refs.docs, ...refs.tables]),
    blogNames(db, session, refs.blog),
    socialNames(db, session, refs.social),
    pictureNames(db, session, refs.media),
    ideaNames(db, session, refs.ideas),
  ]);
  return { people, docs: linked, blog, social, media: pictures, ideas };
}

/** An answer for every number that was asked for. */
const each = <T>(ids: readonly string[], found: Map<string, T>): Record<string, T | Gone> =>
  Object.fromEntries(ids.map((id) => [id, found.get(id) ?? GONE]));

async function peopleNames(db: Read, ids: string[]): Promise<DocNames["people"]> {
  if (ids.length === 0) return {};
  const rows = await db
    .select({ id: members.id, name: sql<string>`coalesce(nullif(${members.name}, ''), ${members.email})` })
    .from(members)
    .where(and(inArray(members.id, ids), sql`${members.status} <> 'pending'`));
  return each(ids, new Map(rows.map((r) => [r.id, { state: "ok" as const, name: r.name }])));
}

async function docTitles(db: Read, session: GuardSession, ids: string[]): Promise<DocNames["docs"]> {
  if (ids.length === 0) return {};
  const rows = await db
    .select({ id: docs.id, title: docs.title })
    .from(docs)
    .where(and(inArray(docs.id, ids), readableDocs(session)));
  return each(ids, new Map(rows.map((r) => [r.id, { state: "ok" as const, title: r.title }])));
}

async function blogNames(db: Read, session: GuardSession, ids: string[]): Promise<DocNames["blog"]> {
  if (ids.length === 0) return {};
  if (!may(session, "blog.view")) return Object.fromEntries(ids.map((id) => [id, NOT_ALLOWED]));
  const rows = await db
    .select({
      id: posts.id,
      title: posts.title,
      status: posts.status,
      app: posts.appSlug,
      scheduledAt: posts.scheduledAt,
      deletedAt: posts.deletedAt,
    })
    .from(posts)
    .where(inArray(posts.id, ids));
  const found = new Map<string, BlogName | Gone | NotAllowed>();
  for (const { id, deletedAt, scheduledAt, ...post } of rows)
    found.set(
      id,
      !inAppScope(session, post.app)
        ? NOT_ALLOWED
        : deletedAt
          ? GONE
          : {
              state: "ok",
              ...post,
              scheduledAt: post.status === "scheduled" ? (scheduledAt?.toISOString() ?? null) : null,
            },
    );
  return each(ids, found);
}

async function socialNames(db: Read, session: GuardSession, ids: string[]): Promise<DocNames["social"]> {
  if (ids.length === 0) return {};
  if (!may(session, ...SOCIAL_READERS)) return Object.fromEntries(ids.map((id) => [id, NOT_ALLOWED]));
  const [rows, open] = await Promise.all([
    db
      .select({
        id: socialPosts.id,
        text: socialPosts.mainText,
        status: socialPosts.status,
        scheduledAt: socialPosts.scheduledAt,
      })
      .from(socialPosts)
      .where(inArray(socialPosts.id, ids)),
    openSocialPosts(db, session, ids),
  ]);
  const found = new Map<string, SocialName | NotAllowed>();
  for (const row of rows)
    found.set(
      row.id,
      open.has(row.id)
        ? {
            state: "ok",
            title: row.text.replace(/\s+/g, " ").trim().slice(0, 80),
            status: row.status,
            scheduledAt: row.status === "queued" ? (row.scheduledAt?.toISOString() ?? null) : null,
          }
        : NOT_ALLOWED,
    );
  return each(ids, found);
}

async function pictureNames(db: Read, session: GuardSession, ids: string[]): Promise<DocNames["media"]> {
  if (ids.length === 0) return {};
  if (!may(session, "blog.view")) return Object.fromEntries(ids.map((id) => [id, NOT_ALLOWED]));
  const rows = await db.select().from(media).where(inArray(media.id, ids));
  const found = new Map<string, PictureName | Gone | NotAllowed>();
  for (const row of rows)
    found.set(
      row.id,
      row.appSlug !== null && !inAppScope(session, row.appSlug)
        ? NOT_ALLOWED
        : row.deletedAt || !row.mimeType.startsWith("image/")
          ? GONE
          : { state: "ok", width: row.width, height: row.height, description: row.description },
    );
  return each(ids, found);
}

async function ideaNames(
  db: Db,
  session: GuardSession,
  filters: IdeaFilterRef[],
): Promise<DocNames["ideas"]> {
  const allowed = may(session, ...PLAN_PERMISSIONS);
  const out: DocNames["ideas"] = {};
  for (const filter of filters) {
    if (!allowed || (filter.app !== null && !inAppScope(session, filter.app))) {
      out[ideaKey(filter)] = NOT_ALLOWED;
      continue;
    }
    const all = (await listIdeas(db, session, { app: filter.app, topic: filter.topic })).filter(
      (i) => filter.month === null || i.plannedOn?.startsWith(filter.month),
    );
    const shown = all
      .sort((a, b) => (a.plannedOn ?? "9999").localeCompare(b.plannedOn ?? "9999"))
      .slice(0, IDEAS_SHOWN);
    const made = await linkedPosts(db, shown);
    out[ideaKey(filter)] = {
      state: "ok",
      more: all.length - shown.length,
      ideas: shown.map((i) => ({
        id: i.id,
        text: ideaPlainText(i.text).replace(/\s+/g, " ").trim().slice(0, 160),
        stage: ideaStage(
          i.postId ? made.blog.get(i.postId)?.status : undefined,
          i.socialPostId ? made.social.get(i.socialPostId)?.status : undefined,
        ),
        plannedOn: i.plannedOn,
        plannedExact: i.plannedExact,
      })),
    };
  }
  return out;
}
