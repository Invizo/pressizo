import { Writable } from "node:stream";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initLogger } from "@studio/core/logging/logger";
import { createBackupFixture, type BackupFixture } from "@studio/core/testing/backup-fixture";
import { listExecutions, startExecution } from "@studio/core/backup/executions";
import { ACTIVITY_RETENTION_CHECK, BACKUP, backupJobs, FORMER_BACKUP } from "./backup";
import { createBoss, registerJobs } from "./index";

const lines: Record<string, unknown>[] = [];
let fx: BackupFixture;
beforeAll(async () => {
  fx = await createBackupFixture();
  initLogger({
    service: "worker",
    level: "info",
    destination: new Writable({
      write(chunk, _e, done) {
        for (const l of String(chunk).split("\n").filter(Boolean)) lines.push(JSON.parse(l));
        done();
      },
    }),
  });
});
afterAll(() => fx?.close());

describe("backup jobs", () => {
  const job = () => backupJobs().find((j) => j.name === BACKUP)!;
  const nothing = { blog: null, timeZone: "Europe/Berlin", log: () => {} };

  it("is skipped when backups are not set up, and looks every few seconds when they are", () => {
    expect(job().skip?.(nothing)).toMatch(/not set up/);
    expect(job().skip?.({ ...nothing, backup: fx.run })).toBeNull();
    expect(job()).toMatchObject({ poll: true });
    expect(job().schedule).toBeUndefined();
  });

  it("does the backup that waits, and a failing one is logged without the password", async () => {
    const backup = { ...fx.run, databaseUrl: "postgres://u:secret-pass@127.0.0.1:1/none" };
    await startExecution(fx.db, { trigger: "manual", now: fx.clock.now });
    await job().handle({ ...nothing, backup }, {} as PgBoss, []);
    expect((await listExecutions(fx.run)).rows).toMatchObject([{ state: "failed" }]);
    expect(lines.find((l) => l.event === "backup.failed")).toBeTruthy();
    expect(JSON.stringify(lines)).not.toContain("secret-pass");
  });

  it("takes the nightly job of earlier versions out of the queue", async () => {
    const boss = createBoss(fx.run.databaseUrl);
    boss.on("error", () => {});
    await boss.start();
    try {
      await boss.createQueue(FORMER_BACKUP);
      await boss.schedule(FORMER_BACKUP, "30 2 * * *");
      await registerJobs(boss, { ...nothing, backup: fx.run }, backupJobs());
      expect((await boss.getSchedules()).map((s) => s.name)).toEqual([ACTIVITY_RETENTION_CHECK]);
    } finally {
      await boss.stop({ graceful: false });
    }
  });

  it("the retention check reports the activity log protection as in place", async () => {
    const job = backupJobs().find((j) => j.name === ACTIVITY_RETENTION_CHECK)!;
    await job.handle(
      { blog: null, timeZone: "Europe/Berlin", log: () => {}, media: { db: fx.db } as never },
      {} as PgBoss,
      [],
    );
    expect(lines.some((l) => l.event === "activity.retention_ok")).toBe(true);
  });
});
