import { jsonResponse } from "../auth/http";
import type { GuardSession } from "../rbac/authorize";
import { NOT_FOUND } from "../rbac/scope";
import { BLOG_POSITIONS } from "./blog";
import { makeBlogCopy } from "./blog-copy";
import { DESCRIPTION_MAX, MAX_VIDEO_BYTES } from "./limits";
import { MEDIA_MESSAGES } from "./messages";
import {
  changeRefusal,
  deleteMedia,
  describeMedia,
  getMedia,
  hasThumb,
  listMedia,
  mediaInScope,
  mediaUsage,
  thumbKey,
  uploadMedia,
  usageCounts,
  usageFor,
  type MediaActor,
  type MediaDeps,
  type MediaRow,
} from "./service";
import { readLimited } from "../net/body";

/** The route-facing half of the library. The routes call the guard first (route-manifest.test.ts). */

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export type MediaView = ReturnType<typeof mediaView>;

export function mediaView(row: MediaRow, usedIn?: number) {
  return {
    id: row.id,
    app: row.appSlug,
    fileName: row.fileName,
    mimeType: row.mimeType,
    kind: row.mimeType.startsWith("video/") ? ("video" as const) : ("image" as const),
    sizeBytes: row.sizeBytes,
    width: row.width,
    height: row.height,
    durationSeconds: row.durationSeconds,
    description: row.description,
    createdAt: row.createdAt.toISOString(),
    fileUrl: `/api/media/${row.id}/file`,
    thumbUrl: hasThumb(row) ? `/api/media/${row.id}/file?size=thumb` : null,
    sourceMediaId: row.sourceMediaId,
    ...(usedIn === undefined ? {} : { usedIn }),
  };
}

/**
 * The app an upload is for, from the `x-app` header. Without one, or with "company", the file is shared by every app,
 * which is what the Studio's own pages send. null: the header holds something that cannot be an app's name.
 */
export function uploadTarget(request: Request): { app: string | null } | null {
  const raw = request.headers.get("x-app")?.trim() ?? "";
  if (raw === "" || raw === "company") return { app: null };
  return SLUG.test(raw) ? { app: raw } : null;
}

/** The app a list is limited to, from `?app=`; "company" lists only the shared files. */
export function listAppFilter(request: Request): string | null {
  const raw = new URL(request.url).searchParams.get("app");
  return raw && SLUG.test(raw) ? raw : null;
}

const badRequest = (message: string) => jsonResponse(400, { error: "bad_request", message });
const notFound = () => jsonResponse(404, { error: NOT_FOUND.code, message: NOT_FOUND.message });

function headerFileName(request: Request): string {
  const raw = request.headers.get("x-file-name") ?? "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** POST /api/media. Body is the raw file; headers `x-file-name` (URL encoded), optional `x-app` and `x-description` (URL encoded). */
export async function handleUpload(
  deps: MediaDeps,
  session: GuardSession,
  actor: MediaActor,
  request: Request,
): Promise<Response> {
  const target = uploadTarget(request);
  if (!target) return badRequest(MEDIA_MESSAGES.appUnknown);
  if (!mediaInScope(session, { appSlug: target.app })) return notFound();
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_VIDEO_BYTES + 1_048_576) {
    return jsonResponse(413, {
      error: "too_large",
      message: MEDIA_MESSAGES.tooLarge("video", declared, MAX_VIDEO_BYTES),
    });
  }
  const bytes = await readLimited(request, MAX_VIDEO_BYTES + 1_048_576);
  if (!bytes)
    return jsonResponse(413, {
      error: "too_large",
      message: MEDIA_MESSAGES.over("video", MAX_VIDEO_BYTES),
    });
  let description = request.headers.get("x-description") ?? "";
  try {
    description = decodeURIComponent(description);
  } catch {
    // keep the raw text
  }
  const result = await uploadMedia(deps, actor, {
    app: target.app,
    fileName: headerFileName(request),
    bytes,
    description,
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(201, { media: mediaView(result.media) });
}

/** GET /api/media?app=&type=&q=&offset= */
export async function handleList(
  deps: MediaDeps,
  session: GuardSession,
  request: Request,
): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const app = q.get("app");
  const type = q.get("type");
  const offset = Math.max(0, Number(q.get("offset") ?? 0) || 0);
  const { items, total } = await listMedia(deps.db, session, {
    app: app && app !== "company" && SLUG.test(app) ? app : null,
    scope: app === "company" ? "company" : undefined,
    type: type === "image" || type === "video" ? type : undefined,
    search: (q.get("q") ?? "").slice(0, 100),
    offset,
  });
  const counts = await usageCounts(deps.db, items);
  return jsonResponse(200, { items: items.map((r) => mediaView(r, counts.get(r.id) ?? 0)), total });
}

/** GET /api/media/:id: the file, where it is used and whether it can be deleted. */
export async function handleDetail(deps: MediaDeps, session: GuardSession, id: string): Promise<Response> {
  const row = await getMedia(deps.db, session, id);
  if (!row) return notFound();
  const usage = await mediaUsage(deps.db, row);
  const visible = await usageFor(deps.db, session, usage);
  return jsonResponse(200, {
    media: mediaView(row, usage.items.length),
    usage: visible.items,
    usedElsewhere: visible.elsewhere,
    changeable: changeRefusal(session, row) === null,
    deletable: usage.blocking.length === 0,
    blockedBy: visible.blocking,
  });
}

/** PATCH /api/media/:id with { description }. Whoever may upload can fill in a description that is still missing. */
export async function handleDescribe(
  deps: MediaDeps,
  session: GuardSession,
  actor: MediaActor,
  id: string,
  body: Record<string, unknown>,
): Promise<Response> {
  const row = await getMedia(deps.db, session, id);
  if (!row) return notFound();
  if (typeof body.description !== "string") return badRequest("Send the new description as text.");
  if (body.description.length > DESCRIPTION_MAX) {
    return badRequest(`A description can be at most ${DESCRIPTION_MAX} characters.`);
  }
  const refusal = row.description.trim() ? changeRefusal(session, row) : null;
  if (refusal) return jsonResponse(refusal.status, { error: refusal.code, message: refusal.message });
  return jsonResponse(200, { media: mediaView(await describeMedia(deps, actor, row, body.description)) });
}

/** DELETE /api/media/:id. The page asks for confirmation first; the server still refuses a file in use. */
export async function handleDelete(
  deps: MediaDeps,
  session: GuardSession,
  actor: MediaActor,
  id: string,
): Promise<Response> {
  const row = await getMedia(deps.db, session, id);
  if (!row) return notFound();
  const result = await deleteMedia(deps, session, actor, row);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { deleted: true });
}

/** GET /api/media/:id/file[?size=thumb]: 302 to a signed link that works for 15 minutes. */
export async function handleFile(
  deps: MediaDeps,
  session: GuardSession,
  id: string,
  request: Request,
): Promise<Response> {
  const row = await getMedia(deps.db, session, id);
  if (!row || !mediaInScope(session, row)) return notFound();
  const wantThumb = new URL(request.url).searchParams.get("size") === "thumb" && hasThumb(row);
  const url = await deps.store.signedUrl(wantThumb ? thumbKey(row.storageKey) : row.storageKey, {
    expiresInSeconds: 15 * 60,
    fileName: row.fileName,
  });
  return new Response(null, {
    status: 302,
    headers: { location: url, "cache-control": "private, max-age=120", "referrer-policy": "no-referrer" },
  });
}

/** POST /api/media/:id/blog-copy with { crop: "cover"|"fit", position?, preview? }. */
export async function handleBlogCopy(
  deps: MediaDeps,
  session: GuardSession,
  actor: MediaActor,
  id: string,
  body: Record<string, unknown>,
): Promise<Response> {
  const row = await getMedia(deps.db, session, id);
  if (!row) return notFound();
  if (body.crop !== "cover" && body.crop !== "fit")
    return badRequest("Choose Crop to 16:9 or Keep the whole picture.");
  const position = BLOG_POSITIONS.find((p) => p === body.position);
  const result = await makeBlogCopy(deps, actor, row, {
    crop: body.crop,
    position,
    preview: body.preview === true,
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(result.media ? 201 : 200, {
    before: result.before,
    after: result.after,
    media: result.media ? mediaView(result.media) : null,
  });
}
