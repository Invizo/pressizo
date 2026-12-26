import type { Db } from "../db/client";
import { activityLog } from "../db/schema";
import { currentVia } from "../logging/context";
import { sanitizeDetails } from "./sanitize";

export type ActivityEvent = {
  action: string;
  memberId?: string | null;
  actorEmail?: string | null;
  actorName?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  targetLabel?: string | null;
  appSlug?: string | null;
  ip?: string | null;
  details?: Record<string, unknown>;
};

/** Appends one entry, with the connected tool it came through, if any. Secrets, sign-in codes and file contents in `details` are removed first. */
export async function record(db: Pick<Db, "insert">, event: ActivityEvent): Promise<void> {
  const via = currentVia();
  await db.insert(activityLog).values({
    action: event.action,
    memberId: event.memberId ?? null,
    actorEmail: event.actorEmail ?? null,
    actorName: event.actorName ?? null,
    targetType: event.targetType ?? null,
    targetId: event.targetId ?? null,
    targetLabel: event.targetLabel ?? null,
    appSlug: event.appSlug ?? null,
    ip: event.ip ?? null,
    details: sanitizeDetails(via ? { ...event.details, via } : (event.details ?? {})),
  });
}
