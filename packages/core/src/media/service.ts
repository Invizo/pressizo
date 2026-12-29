import { randomUUID } from "node:crypto";
import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import sharp from "sharp";
import type { Db } from "../db/client";
import { docs, media, posts, projects, socialPosts, tasks } from "../db/schema";
import { mayWriteDocs, readableDocs } from "../docs/access";
import { record } from "../activity/record";
import { knownApps, lockApp } from "../apps/lock";
import { inAppScope, type GuardSession } from "../rbac/authorize";
import { scopeCondition } from "../rbac/scope";
import { openSocialPosts } from "../rbac/social-posts";
import { mayWorkOnTasks, myProjects } from "../work/access";
import { taskLink } from "../work/link";
import {
  DESCRIPTION_MAX,
  FETCH_LINK_SECONDS,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  VIEW_LINK_SECONDS,
} from "./limits";
import { MEDIA_MESSAGES } from "./messages";
import { blogFileName, cleanDisplayName } from "./names";
import { cleanFile } from "./process";
import { sniffFile } from "./sniff";
import type { ObjectStore } from "./storage";

export type MediaRow = typeof media.$inferSelect;

export type MediaDeps = { db: Db; store: ObjectStore };

export type MediaActor = {
  memberId: string | null;
  email: string | null;
  name: string | null;
  ip?: string | null;
};

export type MediaFailure = { ok: false; status: number; code: string; message: string };
const fail = (status: number, code: string, message: string): MediaFailure => ({
  ok: false,
  status,
  code,
  message,
});

export const THUMB_WIDTH = 480;
export const thumbKey = (storageKey: string): string => `${storageKey}.thumb.webp`;
/** Photos get a small preview for the grid; SVG and video do not. */
export const hasThumb = (row: Pick<MediaRow, "mimeType">): boolean =>
  ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(row.mimeType);

/** A file of no app is shared: every member with at least one app sees and uses it. */
export function mediaInScope(session: GuardSession, row: Pick<MediaRow, "appSlug">): boolean {
  if (row.appSlug === null) return session.member.appScope === null || session.member.appScope.length > 0;
  return inAppScope(session, row.appSlug);
}

/**
 * Why this member may not change or delete a file they can see, or null. A shared file belongs to other teams too, so
 * a member limited to some apps changes only what they added themselves.
 */
export function changeRefusal(
  session: GuardSession,
  row: Pick<MediaRow, "appSlug" | "uploadedBy">,
): MediaFailure | null {
  const allowed =
    row.appSlug !== null || session.member.appScope === null || row.uploadedBy === session.member.id;
  return allowed ? null : fail(403, "not_yours", MEDIA_MESSAGES.notYours);
}

const logOf = (actor: MediaActor) => ({
  memberId: actor.memberId,
  actorEmail: actor.email,
  actorName: actor.name,
  ip: actor.ip ?? null,
});

export type UploadInput = {
  /** null: a shared file, for the posts of every app. */
  app: string | null;
  fileName: string;
  bytes: Buffer;
  description?: string;
  /** Set when the file is a resized copy of another. */
  sourceMediaId?: string;
};

/**
 * Stores one file: the real type is read from the contents (the name and the browser's
 * claim play no part), size limits apply per kind, photos lose their EXIF and GPS data and
 * videos their location atoms before anything is written.
 */
export async function uploadMedia(
  deps: MediaDeps,
  actor: MediaActor,
  input: UploadInput,
): Promise<{ ok: true; media: MediaRow } | MediaFailure> {
  if (input.bytes.length === 0) return fail(400, "empty", MEDIA_MESSAGES.empty);
  const type = await sniffFile(input.bytes);
  if (!type) return fail(415, "unsupported_type", MEDIA_MESSAGES.unsupported);
  const max = type.kind === "video" ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (input.bytes.length > max) {
    return fail(413, "too_large", MEDIA_MESSAGES.tooLarge(type.kind, input.bytes.length, max));
  }
  if (input.app !== null) {
    const [app] = await knownApps(deps.db, [input.app]);
    if (!app) return fail(404, "not_found", MEDIA_MESSAGES.appUnknown);
  }
  let cleaned;
  try {
    cleaned = await cleanFile(input.bytes, type);
  } catch (error) {
    return error instanceof Error && /pixel limit/.test(error.message)
      ? fail(413, "too_large", MEDIA_MESSAGES.tooManyPixels)
      : fail(415, "unreadable", MEDIA_MESSAGES.unsupported);
  }
  let thumb: Buffer | null = null;
  if (hasThumb({ mimeType: type.mime })) {
    thumb = await sharp(cleaned.bytes)
      .resize({ width: THUMB_WIDTH, height: THUMB_WIDTH, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 75 })
      .toBuffer();
  }
  const id = randomUUID();
  const storageKey = `${input.app ?? "company"}/${id}.${type.ext}`;
  try {
    await deps.store.put(storageKey, cleaned.bytes, type.mime);
    if (thumb) await deps.store.put(thumbKey(storageKey), thumb, "image/webp");
  } catch {
    return fail(502, "storage_failed", MEDIA_MESSAGES.storageFailed);
  }
  const fileName = cleanDisplayName(input.fileName);
  const row = await deps.db.transaction(async (tx) => {
    if (input.app !== null && !(await lockApp(tx, input.app))) return null;
    const [made] = await tx
      .insert(media)
      .values({
        id,
        appSlug: input.app,
        storageKey,
        fileName,
        mimeType: type.mime,
        sizeBytes: cleaned.bytes.length,
        width: cleaned.width,
        height: cleaned.height,
        durationSeconds: cleaned.durationSeconds,
        description: (input.description ?? "").slice(0, DESCRIPTION_MAX),
        sourceMediaId: input.sourceMediaId ?? null,
        uploadedBy: actor.memberId,
      })
      .returning();
    return made!;
  });
  if (!row) {
    // The app was removed while the file was on its way.
    await deps.store.remove(storageKey);
    if (thumb) await deps.store.remove(thumbKey(storageKey));
    return fail(404, "not_found", MEDIA_MESSAGES.appUnknown);
  }
  await record(deps.db, {
    ...logOf(actor),
    action: "media.uploaded",
    targetType: "media",
    targetId: id,
    targetLabel: fileName,
    appSlug: input.app,
    details: { mime: type.mime, bytes: cleaned.bytes.length },
  });
  return { ok: true, media: row };
}

export type MediaFilters = {
  app?: string | null;
  /** With `app`: the shared files too, which is what a post of that app can use. */
  withShared?: boolean;
  /** "company" lists only the shared files, which belong to no app. */
  scope?: "company";
  type?: "image" | "video";
  search?: string;
  limit?: number;
  offset?: number;
};

const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** What a list may contain: the filter, inside the member's apps. */
function mediaWhere(session: GuardSession, filters: MediaFilters): (SQL | undefined)[] {
  const conditions: (SQL | undefined)[] = [isNull(media.deletedAt)];
  const scope = session.member.appScope;
  if (scope !== null) {
    conditions.push(
      scope.length === 0 ? sql`false` : or(scopeCondition(session, media.appSlug), isNull(media.appSlug)),
    );
  }
  if (filters.scope === "company") conditions.push(isNull(media.appSlug));
  else if (filters.app) {
    const own = eq(media.appSlug, filters.app);
    conditions.push(filters.withShared ? or(own, isNull(media.appSlug)) : own);
  }
  if (filters.type === "image") conditions.push(sql`${media.mimeType} like 'image/%'`);
  if (filters.type === "video") conditions.push(sql`${media.mimeType} like 'video/%'`);
  if (filters.search?.trim()) {
    const like = `%${escapeLike(filters.search.trim())}%`;
    conditions.push(or(ilike(media.fileName, like), ilike(media.description, like)));
  }
  return conditions;
}

/** Files the member may see, newest first. Rows of other apps are never read. */
export async function listMedia(
  db: Db,
  session: GuardSession,
  filters: MediaFilters = {},
): Promise<{ items: MediaRow[]; total: number }> {
  const where = and(...mediaWhere(session, filters));
  const items = await db
    .select()
    .from(media)
    .where(where)
    .orderBy(desc(media.createdAt), desc(media.id))
    .limit(Math.min(filters.limit ?? 48, 200))
    .offset(filters.offset ?? 0);
  const [{ count } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(media)
    .where(where);
  return { items, total: count };
}

/**
 * The files that follow one the caller has already seen, newest first. A file added meanwhile moves nothing, unlike
 * with an offset. Times are compared in whole milliseconds, because that is all a caller gets to see.
 */
export async function listMediaAfter(
  db: Db,
  session: GuardSession,
  filters: Omit<MediaFilters, "limit" | "offset">,
  after: { createdAt: string; id: string } | null,
  limit: number,
): Promise<MediaRow[]> {
  const created = sql`date_trunc('milliseconds', ${media.createdAt})`;
  return db
    .select()
    .from(media)
    .where(
      and(
        ...mediaWhere(session, filters),
        after
          ? sql`(${created}, ${media.id}) < (${after.createdAt}::timestamptz, ${after.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(sql`${created} desc`, desc(media.id))
    .limit(limit);
}

/** The apps in the member's reach that have files of their own. New files are shared, so this list only shrinks. */
export async function mediaApps(db: Db, session: GuardSession): Promise<string[]> {
  const rows = await db
    .selectDistinct({ app: media.appSlug })
    .from(media)
    .where(and(isNotNull(media.appSlug), ...mediaWhere(session, {})))
    .orderBy(media.appSlug);
  return rows.map((r) => r.app!);
}

/** One file by id, or null when it does not exist or is outside the member's scope (same answer for both). */
export async function getMedia(db: Db, session: GuardSession, id: string): Promise<MediaRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db
    .select()
    .from(media)
    .where(and(eq(media.id, id), isNull(media.deletedAt)));
  return row && mediaInScope(session, row) ? row : null;
}

export type UsageItem = {
  kind: "post" | "social" | "doc" | "task";
  id: string;
  label: string;
  status: string;
  href: string;
};
export type Usage = { items: UsageItem[]; blocking: UsageItem[] };

const POST_BLOCKING = new Set(["visible", "scheduled"]);
const SOCIAL_BLOCKING = new Set(["queued", "publishing"]);

/** Where a file is used: blog posts (cover or image in the text), social posts, docs and tasks. */
export async function mediaUsage(db: Db, row: MediaRow): Promise<Usage> {
  const items: UsageItem[] = [];
  if (row.mimeType.startsWith("image/")) {
    // The start of the address differs from site to site and from app to app. The name holds the start of the file's id.
    const url = `/${blogFileName(row)}`;
    const holds = (text: AnyColumn) => sql`position(${url} in ${text}) > 0`;
    const found = await db
      .select({ id: posts.id, title: posts.title, status: posts.status, slug: posts.slug })
      .from(posts)
      .where(
        and(
          row.appSlug === null ? undefined : eq(posts.appSlug, row.appSlug),
          isNull(posts.deletedAt),
          or(holds(posts.cover), holds(posts.body), holds(posts.draftBody)),
        ),
      );
    for (const p of found) {
      items.push({
        kind: "post",
        id: p.id,
        label: p.title || p.slug,
        status: p.status,
        href: `/posts/${p.id}`,
      });
    }
  }
  const social = await db
    .select({ id: socialPosts.id, text: socialPosts.mainText, status: socialPosts.status })
    .from(socialPosts)
    .where(sql`${socialPosts.mediaIds} @> ARRAY[${row.id}]::uuid[]`);
  for (const s of social) {
    const text = s.text.trim().replace(/\s+/g, " ");
    items.push({
      kind: "social",
      id: s.id,
      label: text ? (text.length > 60 ? `${text.slice(0, 57)}...` : text) : "Social post without text",
      status: s.status,
      href: `/queue?post=${s.id}`,
    });
  }
  const inDocs = await db
    .select({ id: docs.id, title: docs.title })
    .from(docs)
    .where(and(isNull(docs.deletedAt), sql`${docs.mediaIds} @> ARRAY[${row.id}]::uuid[]`));
  for (const d of inDocs)
    items.push({ kind: "doc", id: d.id, label: d.title || "Untitled", status: "doc", href: `/docs/${d.id}` });
  const inTasks = await db
    .select({ id: tasks.id, name: tasks.name, projectId: tasks.projectId })
    .from(tasks)
    .where(and(isNull(tasks.deletedAt), sql`${tasks.mediaIds} @> ARRAY[${row.id}]::uuid[]`));
  for (const t of inTasks)
    items.push({ kind: "task", id: t.id, label: t.name, status: "task", href: taskLink(t.projectId!, t.id) });
  // A doc shows a gap where the picture was and a task says that a file is gone. Readers of the site see nothing of it.
  const blocking = items.filter(
    (i) =>
      (i.kind === "post" && POST_BLOCKING.has(i.status)) ||
      (i.kind === "social" && SOCIAL_BLOCKING.has(i.status)),
  );
  return { items, blocking };
}

export type VisibleUsage = Usage & {
  /** Further places that use the file: in apps this member does not reach, or in docs or tasks they may not open. */
  elsewhere: number;
};

/**
 * The part of a file's use this member may read about. The posts of every app can use a shared file, and the title of
 * a post in another app is not for a member limited to some. The rule for social posts is the one that opens them:
 * every account is linked to one of the member's apps, and a post without an account is its author's. A doc that
 * somebody keeps for themselves is only counted, for everybody else.
 */
export async function usageFor(db: Db, session: GuardSession, usage: Usage): Promise<VisibleUsage> {
  const scope = session.member.appScope;
  const ids = (kind: UsageItem["kind"]) => usage.items.filter((i) => i.kind === kind).map((i) => i.id);
  const inApps =
    ids("post").length === 0
      ? []
      : await db
          .select({ id: posts.id })
          .from(posts)
          .where(and(inArray(posts.id, ids("post")), scopeCondition(session, posts.appSlug)));
  const open =
    ids("doc").length === 0 || !mayWriteDocs(session)
      ? []
      : await db
          .select({ id: docs.id })
          .from(docs)
          .where(and(inArray(docs.id, ids("doc")), readableDocs(session)));
  const openTasks =
    ids("task").length === 0 || !mayWorkOnTasks(session)
      ? []
      : await db
          .select({ id: tasks.id })
          .from(tasks)
          .innerJoin(projects, eq(projects.id, tasks.projectId))
          .where(and(inArray(tasks.id, ids("task")), myProjects(session)));
  const seen = new Set([
    ...[...inApps, ...open, ...openTasks].map((r) => r.id),
    ...(scope === null ? ids("social") : await openSocialPosts(db, session, ids("social"))),
  ]);
  const items = usage.items.filter((i) => seen.has(i.id));
  return {
    items,
    blocking: usage.blocking.filter((i) => seen.has(i.id)),
    elsewhere: usage.items.length - items.length,
  };
}

/** Where several files are used at once, for the grid. */
export async function usageCounts(db: Db, rows: MediaRow[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  await Promise.all(
    rows.map(async (r) => {
      out.set(r.id, (await mediaUsage(db, r)).items.length);
    }),
  );
  return out;
}

export async function describeMedia(
  deps: MediaDeps,
  actor: MediaActor,
  row: MediaRow,
  description: string,
): Promise<MediaRow> {
  const [updated] = await deps.db
    .update(media)
    .set({ description: description.trim().slice(0, DESCRIPTION_MAX) })
    .where(eq(media.id, row.id))
    .returning();
  await record(deps.db, {
    ...logOf(actor),
    action: "media.described",
    targetType: "media",
    targetId: row.id,
    targetLabel: row.fileName,
    appSlug: row.appSlug,
  });
  return updated!;
}

/** Deletes after the caller has confirmed. Refused while a visible post or a scheduled social post uses it. */
export async function deleteMedia(
  deps: MediaDeps,
  session: GuardSession,
  actor: MediaActor,
  row: MediaRow,
): Promise<{ ok: true } | MediaFailure> {
  const refusal = changeRefusal(session, row);
  if (refusal) return refusal;
  const usage = await mediaUsage(deps.db, row);
  if (usage.blocking.length > 0) {
    const { blocking } = await usageFor(deps.db, session, usage);
    const names = blocking.map((b) => `${b.kind === "post" ? "the post" : "the social post"} "${b.label}"`);
    if (blocking.length < usage.blocking.length) names.push("a post outside your apps");
    return fail(409, "in_use", MEDIA_MESSAGES.usedBy(names.join(" and ")));
  }
  await deps.db.update(media).set({ deletedAt: new Date() }).where(eq(media.id, row.id));
  try {
    await deps.store.remove(row.storageKey);
    if (hasThumb(row)) await deps.store.remove(thumbKey(row.storageKey));
  } catch {
    // The row is already hidden; a leftover object is harmless and is not shown to anyone.
  }
  await record(deps.db, {
    ...logOf(actor),
    action: "media.deleted",
    targetType: "media",
    targetId: row.id,
    targetLabel: row.fileName,
    appSlug: row.appSlug,
  });
  return { ok: true };
}

/** A short-lived link for a member's browser. */
export const viewLink = (deps: Pick<MediaDeps, "store">, row: MediaRow): Promise<string> =>
  deps.store.signedUrl(row.storageKey, { expiresInSeconds: VIEW_LINK_SECONDS, fileName: row.fileName });

/** A one-hour link for a network that fetches media by address (Instagram, Threads). Never shown to members. */
export const fetchLink = (deps: Pick<MediaDeps, "store">, row: MediaRow): Promise<string> =>
  deps.store.signedUrl(row.storageKey, { expiresInSeconds: FETCH_LINK_SECONDS, fileName: row.fileName });

export const mediaByIds = (db: Db, ids: string[]): Promise<MediaRow[]> =>
  ids.length === 0
    ? Promise.resolve([])
    : db
        .select()
        .from(media)
        .where(and(inArray(media.id, ids), isNull(media.deletedAt)));
