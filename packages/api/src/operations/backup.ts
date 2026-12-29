import {
  cleanExecutions,
  deleteExecution,
  listExecutions,
  startExecution,
} from "@studio/core/backup/executions";
import { nextRun } from "@studio/core/backup/schedule";
import { readBackupSettings, saveBackupSettings } from "@studio/core/backup/settings";
import {
  BUSY,
  listStorages,
  removeStorage,
  storageById,
  validateStorage,
} from "@studio/core/backup/storages";
import { z } from "zod";
import {
  idField,
  iso,
  isoOrNull,
  notFound,
  operation,
  OperationError,
  time,
  type Operation,
  type OperationContext,
} from "../operation";

/** Backups of the whole Studio, which only an Owner manages. Only the assistant has these. */

const message = z.string().describe("What happened, in words for people.");
const link = z.string().describe("The page in the Studio.");
const done = z.object({ link, message });
const answer = (ctx: OperationContext, text: string) => ({
  link: new URL("/settings/backup", ctx.studio.appUrl).href,
  message: text,
});

const SETUP = {
  area: "backup",
  scope: "write",
  only: "assistant",
  permissions: ["workspace.setup"],
} as const;
const PLAIN = { destructive: false, public: false };
const FINAL = { destructive: true, public: false };

const limits = z.strictObject({
  count: z.number().int().min(0).max(10_000).describe("How many backups are kept. 0: no limit."),
  days: z.number().int().min(0).max(36_500).describe("For how many days. 0: no limit."),
  gigabytes: z.number().min(0).max(1_000_000).describe("Up to which size together. 0: no limit."),
});
const backupId = { id: idField("the backup, as get_backups gives it") };
const storageId = { id: idField("the storage, as get_backups gives it") };

const settings = {
  enabled: z.boolean().describe("Whether backups are made by themselves."),
  frequency: z
    .string()
    .max(100)
    .describe(
      "When: a cron expression with five fields in the time zone of the workspace, or hourly, daily, weekly, monthly, yearly.",
    ),
  timeoutSeconds: z.number().int().min(60).max(36_000).describe("A backup that takes longer is stopped."),
  s3Enabled: z.boolean().describe("Whether copies go to storages outside this server."),
  storageIds: z.array(z.uuid()).max(100).describe("The storages the copies go to."),
  localCopy: z
    .enum(["keep", "delete"])
    .describe("delete: the copy on this server goes once every storage has one."),
  local: limits.describe("What is kept on this server."),
  s3: limits.describe("What is kept in each storage."),
};

export const backupOperations: readonly Operation[] = [
  operation({
    ...SETUP,
    name: "get_backups",
    title: "Show the backups",
    description:
      "When backups are made and how long they are kept, the storages outside this server and whether they answer, and the newest backups. The keys of a storage are never shown.",
    scope: "read",
    http: { method: "GET", path: "/backups" },
    marks: PLAIN,
    input: z.strictObject({}),
    output: z.object({
      ...settings,
      next: time.nullable().describe("When the next one starts, UTC. null: they are switched off."),
      storages: z.array(
        z.object({
          id: z.uuid().describe("The storage's ID."),
          name: z.string().describe("Its name."),
          bucket: z.string().describe("The bucket."),
          works: z.boolean().describe("Whether it answered the last time."),
          problem: z.string().nullable().describe("Why it did not."),
          copies: z.number().int().describe("How many backups are in it."),
        }),
      ),
      backups: z.array(
        z.object({
          id: z.uuid().describe("The backup's ID."),
          state: z.string().describe("running, success, warning or failed."),
          startedAt: time.describe("When it started, UTC."),
          endedAt: time.nullable().describe("When it ended, UTC."),
          bytes: z.number().nullable().describe("Its size."),
          onThisServer: z.boolean().describe("Whether the file is on this server."),
          copies: z.array(z.string()).describe("The storages that have a complete copy."),
        }),
      ),
    }),
    async run({ studio }) {
      const deps = await studio.backup();
      const current = await readBackupSettings(studio.db, deps.start);
      const [storages, { rows }] = await Promise.all([listStorages(studio.db), listExecutions(deps)]);
      return {
        enabled: current.enabled,
        frequency: current.frequency,
        timeoutSeconds: current.timeoutSeconds,
        s3Enabled: current.s3Enabled,
        storageIds: current.storageIds,
        localCopy: current.localCopy,
        local: current.local,
        s3: current.s3,
        next: current.enabled ? iso(nextRun(current.frequency, studio.now(), deps.start.zone)) : null,
        storages: storages.map((s) => ({
          id: s.id,
          name: s.name,
          bucket: s.bucket,
          works: s.usable,
          problem: s.lastError,
          copies: s.copies,
        })),
        backups: rows.map((r) => ({
          id: r.id,
          state: r.state,
          startedAt: iso(r.startedAt),
          endedAt: isoOrNull(r.endedAt),
          bytes: r.sizeBytes,
          onThisServer: r.local,
          copies: r.copies.flatMap((c) => (c.ok ? [c.storageName] : [])),
        })),
      };
    },
  }),

  operation({
    ...SETUP,
    name: "change_backup_settings",
    title: "Change when backups are made and what is kept",
    description:
      "Changes what is sent and leaves the rest. With lower limits the next backup deletes older ones. A storage is added on the page, because its keys are entered there.",
    http: { method: "PATCH", path: "/backups/settings" },
    marks: FINAL,
    input: z.strictObject({
      enabled: settings.enabled.optional(),
      frequency: settings.frequency.optional(),
      timeoutSeconds: settings.timeoutSeconds.optional(),
      s3Enabled: settings.s3Enabled.optional(),
      storageIds: settings.storageIds.optional(),
      localCopy: settings.localCopy.optional(),
      local: settings.local.optional(),
      s3: settings.s3.optional(),
    }),
    output: done,
    async run(ctx, change) {
      const { start } = await ctx.studio.backup();
      const given = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));
      const result = await saveBackupSettings(ctx.studio.db, ctx.actor, given, start);
      if (!result.ok)
        throw new OperationError(422, "invalid_input", "Nothing was saved, because something is not right.", {
          problems: Object.entries(result.fields).map(([field, text]) => ({ field, message: text })),
        });
      return answer(ctx, "The settings for backups are saved.");
    },
  }),

  operation({
    ...SETUP,
    name: "start_backup",
    title: "Make a backup now",
    description:
      "Starts a backup of the database and the files. It runs in the background and can take minutes.",
    http: { method: "POST", path: "/backups" },
    marks: PLAIN,
    input: z.strictObject({}),
    output: done.extend({ id: z.uuid().describe("The backup's ID.") }),
    async run(ctx) {
      const started = await startExecution(ctx.studio.db, { trigger: "manual", by: ctx.actor });
      if (!started.ok) throw new OperationError(409, "running", BUSY.message);
      return { ...answer(ctx, "The backup has started."), id: started.id };
    },
  }),

  operation({
    ...SETUP,
    name: "delete_backup",
    title: "Delete a backup",
    description:
      "Deletes one backup from this server, and its copies in the storages when that is asked for.",
    http: { method: "DELETE", path: "/backups/{id}" },
    marks: FINAL,
    input: z.strictObject({
      ...backupId,
      alsoCopies: z.boolean().default(false).describe("true: the copies in the storages go too."),
    }),
    output: done,
    async run(ctx, { id, alsoCopies }) {
      const result = await deleteExecution(await ctx.studio.backup(), ctx.actor, id, alsoCopies);
      if (!result.ok) throw refusal(result.status, result.message);
      return answer(ctx, "The backup is deleted.");
    },
  }),

  operation({
    ...SETUP,
    name: "clean_backup_list",
    title: "Tidy the list of backups",
    description:
      "Takes entries off the list: failed ones, or those whose files are nowhere any more. No backup is deleted.",
    http: { method: "POST", path: "/backups/clean" },
    marks: PLAIN,
    input: z.strictObject({
      what: z.enum(["failed", "deleted"]).describe("failed, or deleted for those that are nowhere any more."),
    }),
    output: done,
    async run(ctx, { what }) {
      const removed = await cleanExecutions(ctx.studio.db, what);
      return answer(ctx, removed === 1 ? "1 entry is off the list." : `${removed} entries are off the list.`);
    },
  }),

  operation({
    ...SETUP,
    name: "check_backup_storage",
    title: "Check a backup storage",
    description: "Asks a storage whether it answers now, and notes the answer.",
    http: { method: "POST", path: "/backup-storages/{id}/check" },
    marks: PLAIN,
    input: z.strictObject(storageId),
    output: done.extend({ works: z.boolean().describe("Whether it answered.") }),
    async run(ctx, { id }) {
      const row = await storageById(ctx.studio.db, id);
      if (!row) throw notFound("That storage");
      const checked = await validateStorage(await ctx.studio.backup(), row, ctx.studio.now());
      return {
        ...answer(ctx, checked.lastError ?? `${row.name} answers.`),
        works: checked.usable,
      };
    },
  }),

  operation({
    ...SETUP,
    name: "remove_backup_storage",
    title: "Remove a backup storage",
    description:
      "The Studio forgets the storage and its keys, and makes no more copies there. The backups in it stay.",
    http: { method: "DELETE", path: "/backup-storages/{id}" },
    marks: FINAL,
    input: z.strictObject(storageId),
    output: done,
    async run(ctx, { id }) {
      const result = await removeStorage(await ctx.studio.backup(), ctx.actor, id);
      if (!result.ok) throw refusal(result.status, result.message ?? "The storage could not be removed.");
      return answer(ctx, `${result.storage.name} is removed. Its backups are still there.`);
    },
  }),
];

const refusal = (status: number, text: string) =>
  new OperationError(status, status === 404 ? "not_found" : "refused", text);
