import { lastExecutions, listExecutions, type Execution } from "@studio/core/backup/executions";
import { importStatus } from "@studio/core/backup/import";
import { nextRun } from "@studio/core/backup/schedule";
import { readBackupSettings, type BackupSettings } from "@studio/core/backup/settings";
import { listStorages, localAllowed, type StorageView } from "@studio/core/backup/storages";
import { backupDeps } from "./backup";
import { backupText as t } from "./backup-text";
import { ago, dayAndTime, duration, inSentence, size } from "./backup-time";

/** What the Backup pages show, already in words, so the server and the browser draw the same. */
export type Summary = {
  tone: "ok" | "warn" | "crit" | "neutral";
  title: string;
  body: string;
};
export type ExecutionView = {
  id: string;
  state: Execution["state"];
  when: string;
  ago: string;
  took: string | null;
  size: string | null;
  places: string[];
  /** What Download gives: the whole backup from this server, or the database from a storage. */
  download: "archive" | "database" | null;
  copies: { name: string; ok: boolean; reason: string | null; path: string | null }[];
  startedBy: string;
  file: string | null;
  output: string;
};
export type StorageItem = Omit<StorageView, "validatedAt">;
export type BackupView = {
  zone: string;
  settings: Omit<BackupSettings, "handledUntil">;
  storages: StorageItem[];
  /** A Studio on this computer may use a storage on this computer. */
  plainAllowed: boolean;
  summary: Summary;
  /** A backup or an import runs: nothing else can be started, and the page looks again by itself. */
  busy: boolean;
  importProblem: string | null;
  executions: ExecutionView[];
  page: number;
  pages: number;
  clean: { failed: number; deleted: number };
};

export function executionView(run: Execution, zone: string, now: Date): ExecutionView {
  const kept = run.copies.filter((c) => c.ok && c.storageId);
  const finished = run.state === "success" || run.state === "warning";
  const { triggers } = t;
  return {
    id: run.id,
    state: run.state,
    when: dayAndTime(run.startedAt, zone, now),
    ago: ago(run.startedAt, now),
    took: run.endedAt && run.trigger !== "found" ? duration(run.startedAt, run.endedAt) : null,
    size: finished ? size(run.sizeBytes) : null,
    places: finished
      ? [
          ...(run.local ? [t.here] : []),
          ...run.copies.flatMap((c) =>
            !c.ok ? [t.copyFailed(c.storageName)] : c.storageId ? [c.storageName] : [],
          ),
        ]
      : [],
    download: !finished ? null : run.local ? "archive" : kept.length > 0 ? "database" : null,
    copies: run.copies.map((c) => ({ name: c.storageName, ok: c.ok, reason: c.reason, path: c.path })),
    startedBy:
      run.trigger === "manual"
        ? run.startedByName
          ? triggers.manual(run.startedByName)
          : triggers.byCommand
        : (triggers[run.trigger as "schedule" | "import" | "found"] ?? run.trigger),
    file: run.name ? `${run.name}.dump` : null,
    output: run.output,
  };
}

const DAY_MS = 86_400_000;
/** A worker looks for work every few seconds. */
const IGNORED_MS = 60_000;

export function summaryOf(
  input: {
    settings: BackupSettings;
    storages: { name: string }[];
    last: Execution | null;
    good: Execution | null;
    next: Date | null;
  },
  zone: string,
  now: Date,
): Summary {
  const { settings, storages, last, good, next } = input;
  const at = (d: Date) => inSentence(dayAndTime(d, zone, now));
  const say = (tone: Summary["tone"], title: string, ...parts: (string | false | null | undefined)[]) => ({
    tone,
    title,
    body: [...parts, next && t.nextRun(at(next))].filter(Boolean).join(" "),
  });
  if (last?.state === "running") {
    const ignored = !last.claimedAt && now.getTime() - last.startedAt.getTime() > IGNORED_MS;
    return say(ignored ? "warn" : "neutral", t.runningTitle, ignored ? t.noWorker : t.runningBody);
  }
  if (!settings.enabled)
    return say("warn", t.disabledTitle, t.disabledBody, good && t.lastAny(at(good.startedAt)));
  if (!last) return say("neutral", t.noneTitle);
  if (last.state === "failed")
    return say(
      "crit",
      t.failedTitle,
      sentence(last.output.split("\n").at(-1) ?? ""),
      good && t.lastGood(at(good.startedAt)),
    );
  const names = last.copies.filter((c) => c.ok && c.storageId).map((c) => c.storageName);
  if (last.state === "warning")
    return say(
      "warn",
      t.warningTitle,
      t.warningBody(at(last.startedAt)),
      ...last.copies.filter((c) => !c.ok).map((c) => `${c.storageName}: ${sentence(c.reason ?? "")}`),
    );
  const places = new Intl.ListFormat("en-GB").format(names);
  const where = names.length
    ? last.local
      ? t.hereAnd(places)
      : t.onlyThere(places)
    : last.local
      ? t.onlyHere
      : t.nowhere;
  const hint = names.length
    ? null
    : settings.s3Enabled
      ? t.nextHasS3
      : storages.length
        ? t.enableS3
        : t.addStorage;
  return say("ok", t.goodTitle(ago(last.startedAt, now)), where, hint);
}

const sentence = (text: string) => (/[.!?]$/.test(text) || !text ? text : `${text}.`);

export async function backupView(page: number): Promise<BackupView> {
  const deps = await backupDeps();
  const { zone } = deps.start;
  const now = new Date();
  const { handledUntil, ...settings } = await readBackupSettings(deps.db, deps.start);
  const [storages, runs, { last, good }, importing] = await Promise.all([
    listStorages(deps.db),
    listExecutions(deps, page),
    lastExecutions(deps),
    importStatus(deps.db, now),
  ]);
  const next = settings.enabled ? nextRun(settings.frequency, handledUntil, zone) : null;
  return {
    zone,
    settings,
    storages: storages.map(({ validatedAt: _, ...s }) => s),
    plainAllowed: localAllowed(deps.appUrl),
    summary: summaryOf({ settings, storages, last, good, next: next && next > now ? next : null }, zone, now),
    busy: last?.state === "running" || importing?.state === "requested" || importing?.state === "running",
    importProblem:
      importing?.state === "failed" &&
      now.getTime() - new Date(importing.endedAt ?? importing.requestedAt).getTime() < DAY_MS
        ? importing.message
        : null,
    executions: runs.rows.map((run) => executionView(run, zone, now)),
    page,
    pages: runs.pages,
    clean: runs.clean,
  };
}
