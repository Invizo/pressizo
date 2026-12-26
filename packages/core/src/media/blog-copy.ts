import { record } from "../activity/record";
import { resizeForBlog, type BlogResizeOptions } from "./blog";
import { BLOG_IMAGE_MAX_BYTES } from "./limits";
import { MEDIA_MESSAGES } from "./messages";
import { uploadMedia, type MediaActor, type MediaDeps, type MediaFailure, type MediaRow } from "./service";

export type SizeInfo = { sizeBytes: number; width: number | null; height: number | null };

export type BlogCopyResult = {
  ok: true;
  before: SizeInfo;
  after: SizeInfo;
  /** Only set when the copy was saved, not for a preview. */
  media: MediaRow | null;
};

/**
 * The offered resize for a blog image over 1 MB. With `preview` it only works out the sizes so the
 * page can show before and after; without it, it saves the copy as a new library file (the original stays).
 */
export async function makeBlogCopy(
  deps: MediaDeps,
  actor: MediaActor,
  row: MediaRow,
  options: BlogResizeOptions & { preview?: boolean },
): Promise<BlogCopyResult | MediaFailure> {
  const bad = (status: number, code: string, message: string): MediaFailure => ({
    ok: false,
    status,
    code,
    message,
  });
  if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(row.mimeType)) {
    return bad(400, "not_image", MEDIA_MESSAGES.blogNotImage);
  }
  if (row.sizeBytes <= BLOG_IMAGE_MAX_BYTES) return bad(400, "no_copy_needed", MEDIA_MESSAGES.blogNoCopy);
  const original = await deps.store.get(row.storageKey).catch(() => null);
  if (!original) return bad(502, "storage_failed", MEDIA_MESSAGES.storageFailed);
  const resized = await resizeForBlog(original, options);
  const before = { sizeBytes: row.sizeBytes, width: row.width, height: row.height };
  const after = { sizeBytes: resized.bytes.length, width: resized.width, height: resized.height };
  if (options.preview) return { ok: true, before, after, media: null };

  const stem = row.fileName.replace(/\.[A-Za-z0-9]{1,5}$/, "");
  const saved = await uploadMedia(deps, actor, {
    app: row.appSlug,
    fileName: `${stem}-1600x900.${resized.mime === "image/webp" ? "webp" : "jpg"}`,
    bytes: resized.bytes,
    description: row.description,
    sourceMediaId: row.id,
  });
  if (!saved.ok) return saved;
  await record(deps.db, {
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    ip: actor.ip ?? null,
    action: "media.blog_copy",
    targetType: "media",
    targetId: saved.media.id,
    targetLabel: saved.media.fileName,
    appSlug: row.appSlug,
    details: { from: row.id, crop: options.crop, before: before.sizeBytes, after: after.sizeBytes },
  });
  return {
    ok: true,
    before,
    after: { sizeBytes: saved.media.sizeBytes, width: saved.media.width, height: saved.media.height },
    media: saved.media,
  };
}
