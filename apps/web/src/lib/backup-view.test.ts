import type { Execution } from "@studio/core/backup/executions";
import type { BackupSettings } from "@studio/core/backup/settings";
import { describe, expect, it } from "vitest";
import { ago, dayAndTime, duration, size } from "./backup-time";
import { executionView, summaryOf } from "./backup-view";

const ZONE = "Europe/Berlin";
const NOW = new Date("2026-12-25T09:30:00.000Z"); // 10:30 in Berlin
const NEXT = new Date("2026-12-26T02:30:00.000Z");
const settings: BackupSettings = {
  enabled: true,
  frequency: "30 3 * * *",
  timeoutSeconds: 3600,
  s3Enabled: false,
  storageIds: [],
  localCopy: "keep",
  local: { count: 0, days: 30, gigabytes: 0 },
  s3: { count: 0, days: 30, gigabytes: 0 },
};
const run = (values: Partial<Execution> = {}): Execution =>
  ({
    id: "5f2f7d9e-0000-4000-8000-000000000001",
    state: "success",
    trigger: "schedule",
    name: "studio-20261225-033000",
    startedAt: new Date("2026-12-25T02:30:00.000Z"),
    endedAt: new Date("2026-12-25T02:31:12.000Z"),
    claimedAt: new Date("2026-12-25T02:30:01.000Z"),
    startedByName: null,
    sizeBytes: 48_200_000,
    local: true,
    output: "Backup finished",
    copies: [],
    ...values,
  }) as Execution;
const copy = (name: string, values = {}) => ({
  storageId: name,
  storageName: name,
  ok: true,
  reason: null,
  path: `studio-backups/postgres/${name}.dump`,
  ...values,
});
const summary = (values: Partial<Parameters<typeof summaryOf>[0]> = {}) => {
  const last = values.last === undefined ? run() : values.last;
  return summaryOf({ settings, storages: [], last, good: last, next: NEXT, ...values }, ZONE, NOW);
};

describe("the line at the top of the Backup page", () => {
  it("before the first backup says when it comes", () => {
    expect(summary({ last: null })).toEqual({
      tone: "neutral",
      title: "No backup yet",
      body: "Next run: tomorrow, 03:30.",
    });
  });

  it("while one runs", () => {
    const last = run({ state: "running", endedAt: null });
    expect(summary({ last })).toMatchObject({ tone: "neutral", title: "Backup in progress" });
  });

  it("asks for the worker when nobody takes a backup", () => {
    const last = run({ state: "running", endedAt: null, claimedAt: null });
    expect(summary({ last })).toMatchObject({
      tone: "warn",
      body: expect.stringContaining("worker container"),
    });
  });

  it("after a good one says where it is, and what is missing for a copy elsewhere", () => {
    expect(summary()).toEqual({
      tone: "ok",
      title: "Last backup 7 hours ago",
      body: "On this server only. Add an S3 storage to have a copy elsewhere. Next run: tomorrow, 03:30.",
    });
    expect(summary({ last: run({ copies: [copy("R2")] }) }).body).toMatch(
      /^On this server and R2\. Next run/,
    );
    expect(summary({ last: run({ local: false, copies: [copy("R2")] }) }).body).toMatch(/^On R2\. /);
  });

  it("after an S3 warning names the storage and the reason", () => {
    const last = run({
      state: "warning",
      copies: [copy("R2", { ok: false, path: null, reason: "Access denied" })],
    });
    expect(summary({ last })).toMatchObject({
      tone: "warn",
      title: "S3 warning",
      body: expect.stringContaining("not in every storage. R2: Access denied."),
    });
  });

  it("after a failure gives the reason and the last good one", () => {
    const last = run({ state: "failed", output: "Reading the database\nno space left on the disk" });
    const good = run({ startedAt: new Date("2026-12-24T02:30:00.000Z") });
    expect(summary({ last, good })).toEqual({
      tone: "crit",
      title: "The last backup failed",
      body: "no space left on the disk. The last good one is from yesterday, 03:30. Next run: tomorrow, 03:30.",
    });
  });

  it("with the schedule off", () => {
    expect(summary({ settings: { ...settings, enabled: false }, next: null })).toMatchObject({
      tone: "warn",
      title: "Backup is disabled",
      body: "Nothing is backed up automatically. The last backup is from today, 03:30.",
    });
  });
});

describe("a row of Executions", () => {
  it("offers the whole backup from this server, else the database from a storage, else nothing", () => {
    const view = (values: Partial<Execution>) => executionView(run(values), ZONE, NOW);
    expect(view({ copies: [copy("R2")] })).toMatchObject({
      when: "Today, 03:30",
      took: "1 min 12 s",
      size: "48.2 MB",
      places: ["This server", "R2"],
      download: "archive",
    });
    expect(view({ local: false, copies: [copy("R2")] })).toMatchObject({ download: "database" });
    expect(view({ local: false })).toMatchObject({ places: [], download: null });
    expect(view({ state: "failed", local: false })).toMatchObject({ size: null, download: null });
  });

  it("says who started it", () => {
    const by = (values: Partial<Execution>) => executionView(run(values), ZONE, NOW).startedBy;
    expect(by({})).toBe("By the schedule");
    expect(by({ trigger: "manual", startedByName: "Olive Owner" })).toBe("By Olive Owner");
    expect(by({ trigger: "manual" })).toBe("With the command on the server");
  });
});

describe("times and sizes", () => {
  it("names the days next to today in the clock of the workspace", () => {
    const at = (iso: string) => dayAndTime(new Date(iso), ZONE, NOW);
    expect(at("2026-12-24T23:01:00.000Z")).toBe("Today, 00:01");
    expect(at("2026-12-24T22:59:00.000Z")).toBe("Yesterday, 23:59");
    expect(at("2026-12-20T02:30:00.000Z")).toBe("20 December, 03:30");
    expect(at("2025-12-20T02:30:00.000Z")).toBe("20 December 2025, 03:30");
  });

  it("rounds down, so nothing looks older or longer than it is", () => {
    expect(ago(new Date(NOW.getTime() - 30_000), NOW)).toBe("just now");
    expect(ago(new Date(NOW.getTime() - 119 * 60_000), NOW)).toBe("1 hour ago");
    expect(duration(NOW, new Date(NOW.getTime() + 8_400))).toBe("8 s");
    expect(size(300)).toBe("1 KB");
    expect(size(2_345_000_000)).toBe("2.3 GB");
  });
});
