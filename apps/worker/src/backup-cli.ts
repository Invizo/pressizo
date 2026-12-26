/**
 * Backups from the command line, run inside the worker container (docs/backup-restore.md):
 *   pnpm --filter @studio/worker backup                  take a backup now, with the settings of Settings > Backup
 *   pnpm --filter @studio/worker backup:list             list the backups on disk
 *   pnpm --filter @studio/worker backup:restore -- --yes [--dump studio-....dump] [--manifest studio-....manifest.json]
 * Restore writes into RESTORE_DATABASE_URL when set (use this for a drill on a throwaway database), otherwise DATABASE_URL,
 * and puts the files back into the configured bucket. It replaces what is in the target database, so it needs --yes.
 * It is the way for a new, empty server and for one that does not start; otherwise use Import in Settings > Backup.
 */
import { eq } from "drizzle-orm";
import { executeBackup } from "@studio/core/backup/execute";
import { startExecution } from "@studio/core/backup/executions";
import { restoreBackup } from "@studio/core/backup/restore";
import { createBackupStore, listBackups } from "@studio/core/backup/run";
import { settleRestored } from "@studio/core/backup/settle";
import { BUSY } from "@studio/core/backup/storages";
import { config } from "@studio/core/config";
import { createSecretBox, keyRingFromConfig } from "@studio/core/crypto/secrets";
import { createDb, db } from "@studio/core/db/client";
import { runMigrations } from "@studio/core/db/migrations";
import { backupExecutions } from "@studio/core/db/schema";
import { createSmtpMailer } from "@studio/core/mail/mailer";
import { createStorage, storageConfigFrom } from "@studio/core/media/storage";
import { readTimeZone } from "@studio/core/workspace/time-zone";

const [command, ...rest] = process.argv.slice(2).filter((a) => a !== "--");
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};

async function main(): Promise<void> {
  const cfg = config();
  const storageCfg = storageConfigFrom(cfg);
  const store = createBackupStore(storageCfg, createStorage(storageCfg));
  if (command === "backup") {
    const deps = {
      db: db(),
      databaseUrl: cfg.DATABASE_URL,
      dir: cfg.BACKUP_DIR,
      store,
      media: storageCfg,
      box: createSecretBox(keyRingFromConfig(cfg)),
      mailer: createSmtpMailer(cfg),
      appUrl: cfg.APP_URL,
      start: {
        zone: (await readTimeZone(db(), cfg.WORKSPACE_TIME_ZONE)).zone,
        retentionDays: cfg.BACKUP_RETENTION_DAYS,
      },
    };
    const started = await startExecution(deps.db, { trigger: "manual", claim: true });
    if (!started.ok) throw new Error(BUSY.message);
    const [run] = await deps.db.select().from(backupExecutions).where(eq(backupExecutions.id, started.id));
    const { name, state, sizeBytes, output } = await executeBackup(deps, run!);
    if (state === "failed") throw new Error(output);
    console.log(JSON.stringify({ name, state, sizeBytes, output: output.split("\n") }, null, 2));
  } else if (command === "list") {
    console.log(JSON.stringify(await listBackups(cfg.BACKUP_DIR), null, 2));
  } else if (command === "restore") {
    if (!rest.includes("--yes")) {
      throw new Error(
        "Restore replaces the data in the target database. Run it again with --yes to confirm.",
      );
    }
    const target = process.env.RESTORE_DATABASE_URL ?? cfg.DATABASE_URL;
    const result = await restoreBackup({
      databaseUrl: target,
      dir: cfg.BACKUP_DIR,
      dump: flag("dump"),
      manifest: flag("manifest"),
      store,
    });
    await runMigrations(target);
    const restored = createDb(target, 1);
    const { missed } = await settleRestored(restored.db, new Date());
    await restored.sql.end();
    console.log(JSON.stringify({ ...result, missed }, null, 2));
  } else {
    throw new Error("Use one of: backup, list, restore.");
  }
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  },
);
