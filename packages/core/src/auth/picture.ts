import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { record } from "../activity/record";
import { members } from "../db/schema";
import { sniffFile } from "../media/sniff";
import { squarePicture } from "../media/square-picture";
import type { ObjectStore } from "../media/storage";
import type { GuardSession } from "../rbac/authorize";
import { clock, type AuthDeps } from "./deps";
import { jsonResponse } from "./http";
import { profileMessages } from "./messages";
import { refused, startProfileChange, who } from "./profile";
import { readLimited } from "../net/body";

export const PICTURE_MAX_BYTES = 5 * 1024 * 1024;
const PICTURE_SIZE = 256;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Changes with every new picture, so a browser can keep the old one without ever showing it for the new one. */
const versionOf = (key: string) =>
  key
    .split("/")
    .at(-1)!
    .replace(/\.webp$/, "");

export const ownPictureUrl = (key: string | null): string | null =>
  key ? `/api/account/picture?v=${versionOf(key)}` : null;
export const memberPictureUrl = (id: string, key: string | null): string | null =>
  key ? `/api/team/members/${id}/picture?v=${versionOf(key)}` : null;

/** Body: the picture itself. It is stored as a small square without the camera's data about when and where. */
export async function handleSetPicture(
  deps: AuthDeps,
  store: ObjectStore,
  request: Request,
): Promise<Response> {
  const started = await startProfileChange(deps, request);
  if ("response" in started) return started.response;
  const { resolved, ip } = started;
  const input = await readLimited(request, PICTURE_MAX_BYTES);
  if (!input) return refused(413, "too_large", profileMessages.pictureSize);
  const type = await sniffFile(input);
  if (!type || !TYPES.includes(type.mime)) return refused(415, "bad_type", profileMessages.pictureType);
  let bytes: Buffer;
  try {
    bytes = await squarePicture(input, PICTURE_SIZE);
  } catch {
    return refused(400, "unreadable", profileMessages.pictureBroken);
  }
  const key = `avatars/${resolved.member.id}/${randomUUID()}.webp`;
  await store.put(key, bytes, "image/webp");
  await replacePicture(deps, store, resolved.member.id, key);
  await record(deps.db, { action: "member.picture_changed", ...who(resolved, ip) });
  return jsonResponse(200, { image: ownPictureUrl(key) });
}

export async function handleRemovePicture(
  deps: AuthDeps,
  store: ObjectStore,
  request: Request,
): Promise<Response> {
  const started = await startProfileChange(deps, request);
  if ("response" in started) return started.response;
  await removeOwnPicture(deps, store, started.resolved, started.ip);
  return jsonResponse(200, { image: null });
}

/** Takes the member's picture away. False when there was none. */
export async function removeOwnPicture(
  deps: AuthDeps,
  store: ObjectStore,
  session: Pick<GuardSession, "member">,
  ip: string | null,
): Promise<boolean> {
  const removed = await replacePicture(deps, store, session.member.id, null);
  if (removed) await record(deps.db, { action: "member.picture_removed", ...who(session, ip) });
  return removed;
}

/** Points the member at another picture and deletes the one before. True when there was one. */
async function replacePicture(
  deps: AuthDeps,
  store: ObjectStore,
  memberId: string,
  key: string | null,
): Promise<boolean> {
  const before = await deps.db.transaction(async (tx) => {
    const own = eq(members.id, memberId);
    const [row] = await tx.select({ image: members.image }).from(members).where(own).for("update");
    await tx
      .update(members)
      .set({ image: key, updatedAt: clock(deps) })
      .where(own);
    return row?.image ?? null;
  });
  // A leftover file is harmless: nothing points to it any more.
  if (before) await store.remove(before).catch(() => undefined);
  return before !== null;
}

/** The storage key of a member's picture, or null. */
export async function pictureKey(deps: Pick<AuthDeps, "db">, memberId: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(memberId)) return null;
  const [row] = await deps.db.select({ image: members.image }).from(members).where(eq(members.id, memberId));
  return row?.image ?? null;
}

/** Sends the picture itself, so its address in the storage is never handed out. */
export async function pictureResponse(store: ObjectStore, key: string | null): Promise<Response> {
  const bytes = key ? await store.get(key).catch(() => null) : null;
  if (!bytes) return jsonResponse(404, { error: "not_found", message: "There is no picture." });
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": "image/webp",
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
    },
  });
}
