import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { backupExecutions, settings } from "../db/schema";

/** Arbitrary constant, next to the one of bootstrap.ts. */
const BACKUP_LOCK = 72_014_002;
/** The import that was asked for or runs, see import.ts. */
export const IMPORT_KEY = "backup.import";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Starting a backup, deleting one and asking for an import take turns. Each looks whether something runs and acts in
 * the same turn, so no backup can start while files of older ones are being removed.
 */
export function withBackupLock<T>(db: Db, work: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${BACKUP_LOCK})`);
    return work(tx);
  });
}

/** True when neither a backup nor an import runs or waits. */
export async function isIdle(tx: Pick<Db, "select">): Promise<boolean> {
  const [running] = await tx
    .select({ id: backupExecutions.id })
    .from(backupExecutions)
    .where(eq(backupExecutions.state, "running"));
  const [importing] = await tx
    .select({ key: settings.key })
    .from(settings)
    .where(and(eq(settings.key, IMPORT_KEY), sql`${settings.value} ->> 'state' in ('requested', 'running')`));
  return !running && !importing;
}
