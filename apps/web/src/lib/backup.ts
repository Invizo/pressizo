import type { ResolvedSession } from "@studio/core/auth/sessions";
import { clientIp, jsonResponse, proxyTrust } from "@studio/core/auth/http";
import type { ImportDeps } from "@studio/core/backup/import";
import type { BackupActor, FieldErrors } from "@studio/core/backup/settings";
import type { StorageDeps, StorageResult } from "@studio/core/backup/storages";
import { config } from "@studio/core/config";
import { createSecretBox, keyRingFromConfig } from "@studio/core/crypto/secrets";
import { db } from "@studio/core/db/client";
import { storageConfigFrom } from "@studio/core/media/storage";
import { backupText as t } from "./backup-text";
import { timeZone } from "./time-zone";

/** What the backup pages and routes need of this process. The worker does the backups themselves. */
export async function backupDeps(): Promise<StorageDeps & ImportDeps> {
  const cfg = config();
  return {
    db: db(),
    dir: cfg.BACKUP_DIR,
    box: createSecretBox(keyRingFromConfig(cfg)),
    appUrl: cfg.APP_URL,
    media: storageConfigFrom(cfg),
    start: { zone: await timeZone(), retentionDays: cfg.BACKUP_RETENTION_DAYS },
  };
}

export const backupActor = (session: ResolvedSession, request: Request): BackupActor => ({
  memberId: session.member.id,
  email: session.member.email,
  name: session.member.name,
  ip: clientIp(request.headers, proxyTrust(config())),
});

export const fieldsResponse = (fields: FieldErrors): Response =>
  jsonResponse(422, { error: "invalid", message: t.checkFields, fields });

export function storageResponse(result: StorageResult, status = 200): Response {
  if (result.ok) return jsonResponse(status, { storage: result.storage });
  if (result.fields) return fieldsResponse(result.fields);
  return jsonResponse(result.status, { error: "refused", message: result.message });
}

/** An import replaces who may do what, so it asks for the Owner's role itself and not only for a permission. */
export const refusedUnlessOwner = (session: ResolvedSession): Response | null =>
  session.role.key === "owner"
    ? null
    : jsonResponse(403, { error: "forbidden", message: "Your role does not allow this." });

export const isId = (id: string): boolean => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
export const notFound = (): Response => jsonResponse(404, { error: "not_found", message: t.executionGone });
