import http from "node:http";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activityLog, backupCopies, backupExecutions, backupStorages, settings } from "../db/schema";
import { createBackupFixture, type BackupFixture } from "../testing/backup-fixture";
import { readBackupAlert } from "./alerts";
import { backupTick } from "./execute";
import {
  cleanExecutions,
  deleteExecution,
  executionById,
  listExecutions,
  matchFolder,
  startExecution,
} from "./executions";
import { runBackup } from "./run";
import { nextRun } from "./schedule";
import { readBackupSettings, saveBackupSettings } from "./settings";
import { saveStorage } from "./storages";

let fx: BackupFixture;
beforeAll(async () => {
  fx = await createBackupFixture();
});
afterAll(() => fx?.close());

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const put = async (body: Record<string, unknown>) => {
  const result = await saveBackupSettings(fx.db, fx.owner, body, fx.run.start);
  if (!result.ok) throw new Error(JSON.stringify(result.fields));
  return result.settings;
};
const state = () => listExecutions(fx.run);
const manual = async () => {
  const started = await startExecution(fx.db, { trigger: "manual", by: fx.owner, now: fx.clock.now });
  if (!started.ok) throw new Error("something runs");
  return (await backupTick(fx.run))!;
};
const addStorage = async (form: Record<string, unknown>) => {
  const result = await saveStorage(fx.run, fx.owner, null, form);
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.storage;
};
const local = async () => (await readdir(join(fx.run.dir, "postgres")).catch(() => [])).sort();

/** Every test starts with no settings, no entry and an empty folder. */
beforeEach(async () => {
  await fx.db.delete(backupExecutions);
  await fx.db.delete(backupStorages);
  await fx.db.delete(settings);
  await rm(fx.run.dir, { recursive: true, force: true });
  fx.files.clear();
  fx.files.set("media/one.png", "picture");
  fx.mailer.sent.length = 0;
  fx.clock.now = new Date("2027-01-10T09:00:00.000Z");
});

describe("the schedule", () => {
  it("keeps the nightly moment and the days of a Studio in use, and removes none of its backups", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const old = new Date("2027-01-10T02:30:00Z");
    const before = await runBackup({ ...fx.run, now: () => old });
    await matchFolder(fx.db, fx.run.dir);
    const s = await readBackupSettings(fx.db, fx.run.start);
    expect(s).toMatchObject({
      enabled: true,
      frequency: "30 3 * * *",
      local: { count: 0, days: 30, gigabytes: 0 },
    });
    expect(nextRun(s.frequency, s.handledUntil, "Europe/Berlin").toISOString()).toBe(
      "2027-01-11T02:30:00.000Z",
    );
    expect((await state()).rows).toMatchObject([
      { trigger: "found", state: "success", name: before.name, sizeBytes: before.sizeBytes, local: true },
    ]);
    expect(await backupTick(fx.run)).toBeNull();
    expect(await local()).toEqual([before.dump]);
  });

  it("runs once at the moment, not before and not twice, and catches up once after a pause", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    await put({ frequency: "daily" });
    fx.clock.now = new Date("2027-01-10T22:59:59Z");
    expect(await backupTick(fx.run)).toBeNull();
    fx.clock.now = new Date("2027-01-10T23:00:01Z");
    expect(await backupTick(fx.run)).toMatchObject({ trigger: "schedule", state: "success" });
    fx.clock.advance(MINUTE);
    expect(await backupTick(fx.run)).toBeNull();
    fx.clock.advance(5 * DAY);
    expect(await backupTick(fx.run)).toMatchObject({ trigger: "schedule" });
    expect(await backupTick(fx.run)).toBeNull();
  });

  it("does nothing on its own while disabled, and Back up now still works", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    await put({ frequency: "every_minute", enabled: false });
    fx.clock.advance(DAY);
    expect(await backupTick(fx.run)).toBeNull();
    expect(await manual()).toMatchObject({
      trigger: "manual",
      state: "success",
      startedByName: "owner@example.com",
    });
    // Enabled again, it starts with the next moment and not with those of the pause.
    await put({ enabled: true, frequency: "daily" });
    expect(await backupTick(fx.run)).toBeNull();
    expect(await local()).toHaveLength(1);
  });

  it("saves nothing when a value is wrong, and names the field", async () => {
    const wrong = {
      frequency: "every day at noon",
      timeoutSeconds: "59",
      local: { count: "-1", days: "1.5", gigabytes: "x" },
    };
    const result = await saveBackupSettings(fx.db, fx.owner, wrong, fx.run.start);
    expect(result).toMatchObject({ ok: false });
    expect(Object.keys(result.ok ? {} : result.fields)).toEqual([
      "frequency",
      "timeoutSeconds",
      "local.count",
      "local.days",
      "local.gigabytes",
    ]);
    expect(await readBackupSettings(fx.db, fx.run.start)).toMatchObject({
      frequency: "30 3 * * *",
      timeoutSeconds: 3600,
    });
    expect(await saveBackupSettings(fx.db, fx.owner, { s3Enabled: true }, fx.run.start)).toMatchObject({
      fields: { storageIds: expect.any(String) },
    });
  });
});

describe("one backup at a time", () => {
  it("starts one of two that are asked for at once, and shows the one that runs", async () => {
    const both = await Promise.all(
      [1, 2].map(() => startExecution(fx.db, { trigger: "manual", by: fx.owner })),
    );
    const started = both.find((r) => r.ok) as { id: string };
    expect(both).toContainEqual({ ok: false, running: started.id });
    expect((await state()).rows).toHaveLength(1);
    // Files cannot be removed while it runs: it may be about to list them.
    expect(await deleteExecution(fx.run, fx.owner, started.id, false)).toMatchObject({ status: 409 });
  });

  it("leaves out a moment that passes while another backup runs", async () => {
    await put({ frequency: "every_minute" });
    await startExecution(fx.db, { trigger: "manual", claim: true, now: new Date() });
    fx.clock.now = new Date(Date.now() + 90_000);
    expect(await backupTick(fx.run)).toBeNull();
    expect((await state()).rows).toHaveLength(1);
  });

  it("marks a run as failed when its worker is gone", async () => {
    await startExecution(fx.db, { trigger: "manual", claim: true, now: fx.clock.now });
    fx.clock.advance(3 * MINUTE);
    await backupTick(fx.run);
    expect((await state()).rows).toMatchObject([
      { state: "failed", output: expect.stringContaining("worker stopped") },
    ]);
  });
});

describe("a run that fails", () => {
  it("says why, without the password, and leaves older backups alone", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    await put({ local: { count: 1, days: 0, gigabytes: 0 } });
    const good = await manual();
    fx.clock.advance(DAY);
    await startExecution(fx.db, { trigger: "manual", now: fx.clock.now });
    const broken = await backupTick({
      ...fx.run,
      databaseUrl: fx.run.databaseUrl.replace(/\/[^/]+$/, "/missing"),
    });
    expect(broken).toMatchObject({
      state: "failed",
      local: false,
      name: null,
      output: expect.stringContaining("pg_dump failed"),
    });
    expect(broken!.output).not.toContain("studio:studio");
    expect(await local()).toEqual([`${good.name}.dump`]);
  });

  it("is stopped after the timeout, and the message names it", async () => {
    await put({ timeoutSeconds: 60 });
    await fx.db
      .update(settings)
      .set({ value: { ...(await readBackupSettings(fx.db, fx.run.start)), timeoutSeconds: 1 } })
      .where(eq(settings.key, "backup"));
    await startExecution(fx.db, { trigger: "manual", now: fx.clock.now });
    // Stands in for a slow pg_dump: a program that takes no notice of its arguments and does not end.
    const run = await backupTick({ ...fx.run, pgBin: join(import.meta.dirname, "../testing/slow-bin") });
    expect(run).toMatchObject({ state: "failed", output: "Stopped after the timeout of 1 seconds." });
  });
});

describe("copies in S3", () => {
  it("sends a backup in the layout of the folder, each file once, with the manifest last", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const bucket = await fx.bucket();
    await addStorage({ ...bucket.form, path: "team" });
    await put({ s3Enabled: true });
    const first = await manual();
    expect(first.state).toBe("success");
    const root = "team/studio-backups";
    expect(await bucket.keys()).toEqual([
      `${root}/media/manifests/${first.name}.manifest.json`,
      `${root}/media/objects/media/one.png`,
      `${root}/postgres/${first.name}.dump`,
    ]);
    fx.files.set("media/two.png", "second");
    fx.clock.advance(DAY);
    const second = await manual();
    expect(second.output).toContain("complete, 1 files sent");
    const { rows } = await state();
    expect(rows[0]!.copies).toMatchObject([{ ok: true, path: `${root}/postgres/${second.name}.dump` }]);
  });

  it("keeps the backup here and shows S3 warning when one of two storages refuses", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const [a, b] = [await fx.bucket(), await fx.bucket()];
    await addStorage({ ...a.form, name: "R2" });
    const refusing = await addStorage({ ...b.form, name: "Amazon S3" });
    await fx.db
      .update(backupStorages)
      .set({ bucket: "was-deleted" })
      .where(eq(backupStorages.id, refusing.id));
    await put({ s3Enabled: true, localCopy: "delete" });
    const run = await manual();
    expect(run).toMatchObject({ state: "warning", local: true });
    expect(run.output).toContain("Amazon S3, try 3:");
    expect((await executionById(fx.run, run.id))!.copies).toMatchObject([
      { storageName: "R2", ok: true },
      { storageName: "Amazon S3", ok: false, reason: expect.stringContaining("NoSuchBucket") },
    ]);
    expect(await local()).toHaveLength(1);
  });

  it("goes on after a connection that broke half way, and takes a lost answer for what it is", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const bucket = await fx.bucket();
    const target = new URL(fx.run.media.endpoint);
    let sent = 0;
    const flaky = http.createServer((req, res) => {
      const isPut = req.method === "PUT";
      if (isPut) sent += 1;
      // The first file is refused by a closed connection, and the answer to the dump never arrives.
      if (isPut && sent <= 2) return void req.socket.destroy();
      const on = http.request(
        { host: target.hostname, port: target.port, path: req.url, method: req.method, headers: req.headers },
        (answer) => {
          if (isPut && req.url!.includes(".dump") && sent <= 4) return void req.socket.destroy();
          res.writeHead(answer.statusCode!, answer.headers);
          answer.pipe(res);
        },
      );
      on.on("error", () => res.destroy());
      req.pipe(on);
    });
    await new Promise<void>((ready) => flaky.listen(0, "127.0.0.1", ready));
    const { port } = flaky.address() as { port: number };
    try {
      await addStorage({ ...bucket.form, name: "Flaky", host: "127.0.0.1", port: String(port) });
      await put({ s3Enabled: true });
      const run = await manual();
      expect(run.output).toMatch(/Flaky, try 1: .*could not be reached/);
      expect(run.state).toBe("success");
      expect(await bucket.keys()).toHaveLength(3);
    } finally {
      flaky.close();
      flaky.closeAllConnections();
    }
  });

  it("deletes the local copy only after the upload, and leaves older ones where they are", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const [a, b] = [await fx.bucket(), await fx.bucket()];
    const first = await addStorage(a.form);
    await put({ s3Enabled: true, localCopy: "delete" });
    const old = await manual();
    expect(old).toMatchObject({ state: "success", local: false });
    expect(await local()).toEqual([]);
    const next = await addStorage(b.form);
    await put({ storageIds: [next.id] });
    fx.clock.advance(DAY);
    await manual();
    expect((await executionById(fx.run, old.id))!.copies).toMatchObject([{ storageId: first.id, ok: true }]);
    expect(await a.keys()).toHaveLength(3);
    expect(await b.keys()).toHaveLength(3);
  });
});

describe("retention", () => {
  it("keeps 7 days here and 90 in S3, and touches nothing it did not write", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const bucket = await fx.bucket();
    await bucket.put("studio-backups/postgres/notes.dump", "not ours");
    await bucket.put("studio-backups/media/objects/media/one-more.png", "not ours");
    await addStorage(bucket.form);
    await put({
      s3Enabled: true,
      local: { count: 0, days: 7, gigabytes: 0 },
      s3: { count: 0, days: 90, gigabytes: 0 },
    });
    fx.files.set("media/only-first.png", "gone later");
    const first = await manual();
    fx.files.delete("media/only-first.png");
    fx.clock.advance(30 * DAY);
    const second = await manual();
    expect(await local()).toEqual([`${second.name}.dump`]);
    expect(await executionById(fx.run, first.id)).toMatchObject({ local: false, copies: [{ ok: true }] });

    fx.clock.advance(61 * DAY);
    const third = await manual();
    const keys = await bucket.keys();
    expect(keys.filter((k) => k.endsWith(".dump"))).toEqual([
      "studio-backups/postgres/notes.dump",
      `studio-backups/postgres/${second.name}.dump`,
      `studio-backups/postgres/${third.name}.dump`,
    ]);
    expect(keys).toContain("studio-backups/media/objects/media/one.png");
    expect(keys).toContain("studio-backups/media/objects/media/one-more.png");
    expect(keys).not.toContain("studio-backups/media/objects/media/only-first.png");
    const { clean } = await state();
    expect(clean).toEqual({ failed: 0, deleted: 1 });
    expect(await cleanExecutions(fx.db, "deleted")).toBe(1);
    expect(await executionById(fx.run, first.id)).toBeNull();
  });
});

describe("deleting", () => {
  it("deletes the file here and the entry, and the copies only when asked", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const bucket = await fx.bucket();
    await addStorage(bucket.form);
    await put({ s3Enabled: true });
    const [a, b] = [await manual(), await manual()];
    expect(await deleteExecution(fx.run, fx.owner, a.id, false)).toEqual({ ok: true });
    expect(await local()).toEqual([`${b.name}.dump`]);
    expect((await bucket.keys()).filter((k) => k.endsWith(".dump"))).toHaveLength(2);
    expect(await deleteExecution(fx.run, fx.owner, b.id, true)).toEqual({ ok: true });
    // The picture is still needed by the backup that stayed there.
    expect(await bucket.keys()).toEqual([
      `studio-backups/media/manifests/${a.name}.manifest.json`,
      "studio-backups/media/objects/media/one.png",
      `studio-backups/postgres/${a.name}.dump`,
    ]);
    expect(await fx.db.$count(backupCopies)).toBe(0);
    expect(await fx.db.$count(activityLog, eq(activityLog.action, "backup.deleted"))).toBe(2);
    expect(await deleteExecution(fx.run, fx.owner, b.id, true)).toMatchObject({ status: 404 });
  });
});

describe("telling the Owners", () => {
  const subjects = () => fx.mailer.to("owner@example.com").map((m) => m.subject);

  it("mails at the first failed upload, once a day while it lasts, and when it works again", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const bucket = await fx.bucket();
    const storage = await addStorage({ ...bucket.form, name: "R2" });
    await put({ s3Enabled: true, frequency: "hourly" });
    const good = { bucket: storage.bucket };
    await fx.db.update(backupStorages).set({ bucket: "key-was-revoked" });
    for (let hour = 0; hour < 3; hour += 1) {
      fx.clock.advance(60 * MINUTE);
      expect(await backupTick(fx.run)).toMatchObject({ state: "warning", local: true });
    }
    expect(subjects()).toEqual(["A backup of the Studio failed"]);
    expect(fx.mailer.sent[0]!.text).toMatch(/R2: .*key-was-revoked/);
    expect(fx.mailer.sent[0]!.text).toContain("http://localhost:3010/settings/backup/executions");
    fx.clock.advance(DAY);
    await backupTick(fx.run);
    expect(subjects()).toHaveLength(2);
    expect(await readBackupAlert(fx.db)).toMatchObject({ problem: expect.stringContaining("R2") });

    await fx.db.update(backupStorages).set(good);
    fx.clock.advance(60 * MINUTE);
    expect(await backupTick(fx.run)).toMatchObject({ state: "success" });
    expect(subjects().slice(2)).toEqual(["Backups work again"]);
    expect(await readBackupAlert(fx.db)).toBeNull();
    fx.clock.advance(60 * MINUTE);
    await backupTick(fx.run);
    expect(subjects()).toHaveLength(3);
    expect((await readBackupSettings(fx.db, fx.run.start)).enabled).toBe(true);
  });

  it("tries again with the next failure when the mail could not be sent", async () => {
    const run = { ...fx.run, databaseUrl: fx.run.databaseUrl.replace(/\/[^/]+$/, "/missing") };
    const mailer = { send: () => Promise.reject(new Error("mail server is down")) };
    await startExecution(fx.db, { trigger: "manual", now: fx.clock.now });
    await backupTick({ ...run, mailer });
    expect(await readBackupAlert(fx.db)).toMatchObject({ mailedAt: null });
    await startExecution(fx.db, { trigger: "manual", now: fx.clock.now });
    await backupTick(run);
    expect(subjects()).toHaveLength(1);
  });
});
