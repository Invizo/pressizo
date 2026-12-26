import type { ImportSource } from "@studio/core/backup/import";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Where a backup to import is, from a request: { from: "server", path } or { from: "storage", storageId, path }. */
export const importSource = (body: Record<string, unknown>): ImportSource =>
  body.from === "storage"
    ? { from: "storage", storageId: text(body.storageId), path: text(body.path) }
    : { from: "server", path: text(body.path) };
