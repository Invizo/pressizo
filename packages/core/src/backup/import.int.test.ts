import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readdir, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSecretBox } from "../crypto/secrets";
import {
  accessTokens,
  activityLog,
  apps,
  backupExecutions,
  members,
  posts,
  sessions,
  settings,
  socialAccounts,
  socialDeliveries,
  socialPosts,
} from "../db/schema";
import { createBackupFixture, type BackupFixture } from "../testing/backup-fixture";
import { packBackup } from "./archive";
import { databaseOf } from "./databases";
import { backupTick, executeBackup } from "./execute";
import { claimExecution, startExecution } from "./executions";
import {
  checkSource,
  claimImport,
  dropOldUploads,
  readImport,
  receiveUpload,
  requestImport,
  UNCHANGED,
  type ImportSource,
} from "./import";
import { runImport } from "./import-run";
import { readMaintenance } from "./maintenance";
import { readBackupSettings, saveBackupSettings } from "./settings";
import { saveStorage } from "./storages";

const HOUR = 3600_000;
let fx: BackupFixture;
beforeAll(async () => {
  fx = await createBackupFixture();
});
afterAll(() => fx?.close());

const hash = () => randomBytes(8).toString("hex");
const account = async (name: string) =>
  (
    await fx.db
      .insert(socialAccounts)
      .values({
        network: "bluesky",
        targetKind: "profile",
        externalId: hash(),
        name,
        credentialsEnc: fx.run.box.encrypt("app-password"),
      })
      .returning()
  )[0]!;
const queued = async (mainText: string, accountId: string, inMs: number) => {
  const scheduledAt = new Date(fx.clock.now.getTime() + inMs);
  const [post] = await fx.db
    .insert(socialPosts)
    .values({ mainText, status: "queued", scheduledAt })
    .returning();
  await fx.db
    .insert(socialDeliveries)
    .values({ socialPostId: post!.id, accountId, nextAttemptAt: scheduledAt });
  return post!;
};
const backup = async () => {
  await startExecution(fx.db, { trigger: "manual", by: fx.owner, now: fx.clock.now });
  const run = (await claimExecution(fx.db, fx.clock.now))!;
  return executeBackup(fx.run, run);
};
const onServer = (name: string): ImportSource => ({ from: "server", path: `postgres/${name}.dump` });
const doImport = async (source: ImportSource, deps = fx.run) => {
  const asked = await requestImport(deps, fx.owner, source, "RESTORE", fx.clock.now);
  if (!asked.ok) throw new Error(asked.message);
  return runImport(deps, (await claimImport(fx.db, deps.dir, fx.clock.now))!);
};
const databases = async () => {
  const own = databaseOf(fx.run.databaseUrl);
  const rows = await fx.temp.sql<{ datname: string }[]>`
    select datname from pg_database where starts_with(datname, ${own}) order by datname`;
  return rows.map((r) => r.datname.slice(own.length));
};
const texts = async () => (await fx.db.select().from(socialPosts)).map((p) => p.mainText).sort();

beforeEach(async () => {
  await fx.db.delete(backupExecutions);
  await fx.db.delete(settings);
  await fx.db.delete(socialPosts);
  await fx.db.delete(socialAccounts);
  await fx.db.delete(accessTokens);
  await rm(fx.run.dir, { recursive: true, force: true });
  await mkdir(fx.run.dir, { recursive: true });
  fx.files.clear();
  fx.files.set("media/one.png", "picture");
  fx.clock.now = new Date("2027-01-10T09:00:00.000Z");
});
afterEach(() => expect(readMaintenance(fx.run.dir)).toBeNull());

describe("import a backup", () => {
  it("brings back yesterday, signs everybody out, sends nothing twice and keeps the state from before", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const { id: accountId } = await account("Shop");
    const passed = await queued("goes out in an hour", accountId, HOUR);
    const later = await queued("goes out next week", accountId, 7 * 24 * HOUR);
    const early = await queued("was sent early", accountId, 6 * 24 * HOUR);
    const [app] = await fx.db
      .insert(apps)
      .values({ slug: "shop", name: "Shop" } as never)
      .returning();
    const [blog] = await fx.db
      .insert(posts)
      .values({
        appSlug: app!.slug,
        slug: "news",
        date: "2027-01-10",
        status: "scheduled",
        scheduledAt: new Date(fx.clock.now.getTime() + HOUR),
      })
      .returning();
    const token = async (name: string) =>
      (
        await fx.db
          .insert(accessTokens)
          .values({
            memberId: fx.ownerId,
            name,
            tokenHash: hash(),
            lastFour: "abcd",
            scopes: ["read"],
            expiresAt: new Date("2028-01-01"),
          })
          .returning()
      )[0]!;
    const ended = await token("was ended since");
    const live = await token("still in use");
    const session = () =>
      fx.db.insert(sessions).values({
        tokenHash: hash(),
        memberId: fx.ownerId,
        csrfSecret: "x",
        expiresAt: new Date("2028-01-01"),
      });
    await session();
    const out = await queued("went out before", accountId, -HOUR);
    await fx.db.update(socialPosts).set({ status: "published" }).where(eq(socialPosts.id, out.id));
    await fx.db
      .update(socialDeliveries)
      .set({
        status: "published",
        publishedAt: fx.clock.now,
        commentStatus: "waiting",
        commentAt: fx.clock.now,
      })
      .where(eq(socialDeliveries.socialPostId, out.id));
    const yesterday = await backup();

    fx.clock.advance(24 * HOUR);
    await session();
    const guest = await fx.addMember("new@example.com");
    await fx.db.insert(socialPosts).values({ mainText: "written today" });
    await fx.db.update(accessTokens).set({ revokedAt: fx.clock.now }).where(eq(accessTokens.id, ended.id));
    await fx.db
      .update(socialDeliveries)
      .set({ status: "published", publishedAt: fx.clock.now })
      .where(eq(socialDeliveries.socialPostId, early.id));
    await saveBackupSettings(fx.db, fx.owner, { frequency: "weekly" }, fx.run.start);
    fx.files.delete("media/one.png");
    fx.files.set("media/today.png", "stays");

    expect(await doImport(onServer(yesterday.name!))).toMatchObject({ state: "done", message: null });

    expect(await texts()).toEqual([
      "goes out in an hour",
      "goes out next week",
      "was sent early",
      "went out before",
    ]);
    expect(await fx.db.$count(members, eq(members.id, guest))).toBe(0);
    expect(await fx.db.$count(sessions)).toBe(0);
    const status = async (id: string) =>
      (await fx.db.select().from(socialPosts).where(eq(socialPosts.id, id)))[0]!.status;
    expect([await status(passed.id), await status(later.id), await status(early.id)]).toEqual([
      "missed",
      "queued",
      "missed",
    ]);
    // Its first comment may be there already, so it is not added a second time by itself.
    expect(await status(out.id)).toBe("published");
    expect(
      (await fx.db.select().from(socialDeliveries).where(eq(socialDeliveries.socialPostId, out.id)))[0],
    ).toMatchObject({
      status: "published",
      commentStatus: "failed",
      commentError: expect.stringContaining("may be there already"),
    });
    expect((await fx.db.select().from(posts).where(eq(posts.id, blog!.id)))[0]).toMatchObject({
      status: "failed",
      lastError: expect.stringContaining("not sent"),
    });
    const revoked = async (id: string) =>
      (await fx.db.select().from(accessTokens).where(eq(accessTokens.id, id)))[0]!.revokedAt;
    expect(await revoked(ended.id)).not.toBeNull();
    expect(await revoked(live.id)).toBeNull();
    // Files come back, and what is newer is left alone.
    expect([...fx.files]).toEqual([
      ["media/today.png", "stays"],
      ["media/one.png", "picture"],
    ]);

    // The list of backups and the schedule are those of today, with the state from before in it.
    const runs = await fx.db.select().from(backupExecutions).orderBy(backupExecutions.startedAt);
    expect(runs).toMatchObject([
      { name: yesterday.name, trigger: "manual" },
      { trigger: "import", state: "success", local: true, startedByName: "owner@example.com" },
    ]);
    expect((await readBackupSettings(fx.db, fx.run.start)).frequency).toBe("weekly");
    expect(await fx.db.$count(activityLog, eq(activityLog.action, "backup.imported"))).toBe(1);

    // The database from before is there until the next backup succeeds.
    fx.clock.advance(HOUR);
    expect(await doImport(onServer(runs[1]!.name!))).toMatchObject({ state: "done" });
    expect(await texts()).toContain("written today");
    expect(await databases()).toEqual(["", expect.stringMatching(/^_before_\d{8}-\d{6}$/)]);
    fx.clock.advance(HOUR);
    expect(await backup()).toMatchObject({ state: "success" });
    expect(await databases()).toEqual([""]);
  });

  it("reads an uploaded archive with its files, and removes the upload afterwards", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    await fx.db.insert(socialPosts).values({ mainText: "in the archive" });
    const taken = await backup();
    const archive = join(await mkdtemp(join(tmpdir(), "studio-archive-")), "backup.tar.gz");
    await pipeline(await packBackup(fx.run.dir, taken.name!), createWriteStream(archive));
    expect(execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }).trim().split("\n")).toEqual([
      `postgres/${taken.name}.dump`,
      `media/manifests/${taken.name}.manifest.json`,
      "media/objects/media/one.png",
    ]);
    // As on a new server: the folder is empty and the files are gone.
    await rm(fx.run.dir, { recursive: true, force: true });
    await fx.db.delete(socialPosts);
    fx.files.clear();
    fx.clock.advance(HOUR);
    const blob = new Blob([execFileSync("cat", [archive], { maxBuffer: 1e8 })]);
    const checked = await receiveUpload(fx.run, blob.stream(), blob.size);
    expect(checked).toMatchObject({ name: taken.name, takenAt: "2027-01-10T09:00:00.000Z", files: "some" });
    expect(await doImport(checked.source)).toMatchObject({ state: "done" });
    expect(await texts()).toEqual(["in the archive"]);
    expect(Object.fromEntries(fx.files)).toEqual({ "media/one.png": "picture" });
    expect(await readdir(join(fx.run.dir, "imports"))).toEqual([]);
  });

  it("reads a backup from a storage", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const bucket = await fx.bucket();
    const storage = await saveStorage(fx.run, fx.owner, null, bucket.form);
    if (!storage.ok) throw new Error("not saved");
    await saveBackupSettings(fx.db, fx.owner, { s3Enabled: true }, fx.run.start);
    await fx.db.insert(socialPosts).values({ mainText: "far away" });
    const taken = await backup();
    await fx.db.delete(socialPosts);
    fx.files.clear();
    await rm(fx.run.dir, { recursive: true, force: true });
    fx.clock.advance(HOUR);
    const source = {
      from: "storage" as const,
      storageId: storage.storage.id,
      path: `studio-backups/postgres/${taken.name}.dump`,
    };
    expect(await checkSource(fx.run, source)).toMatchObject({ name: taken.name, files: 1 });
    await expect(checkSource(fx.run, { ...source, path: "studio-backups/postgres/no.dump" })).rejects.toThrow(
      "no such backup",
    );
    expect(await doImport(source)).toMatchObject({ state: "done" });
    expect(await texts()).toEqual(["far away"]);
    expect([...fx.files.keys()]).toEqual(["media/one.png"]);
  });
});

describe("an import that fails changes nothing", () => {
  const unchanged = async (result: { state: string; message: string | null }, reason: string) => {
    expect(result).toMatchObject({ state: "failed", message: expect.stringContaining(reason) });
    expect(result.message).toContain(UNCHANGED);
    expect(await readImport(fx.db)).toMatchObject({ state: "failed" });
    expect(await texts()).toEqual(["present"]);
    expect((await databases()).filter((d) => d.startsWith("_import"))).toEqual([]);
    expect([...fx.files.keys()]).toEqual(["media/one.png"]);
  };

  it("when the file ends half way", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const taken = await backup();
    await fx.db.insert(socialPosts).values({ mainText: "present" });
    await truncate(join(fx.run.dir, "postgres", `${taken.name}.dump`), 20_000);
    fx.clock.advance(HOUR);
    await unchanged(await doImport(onServer(taken.name!)), "pg_restore failed");
  });

  it("when it was made with another ENCRYPTION_KEY", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    await account("Shop");
    const taken = await backup();
    await fx.db.insert(socialPosts).values({ mainText: "present" });
    fx.clock.advance(HOUR);
    const box = createSecretBox({ current: 1, keys: { 1: randomBytes(32) } });
    await unchanged(await doImport(onServer(taken.name!), { ...fx.run, box }), "ENCRYPTION_KEY");
  });

  it("when it is from a newer version of the Studio", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const newer = 4_000_000_000_000;
    await fx.temp.sql`insert into drizzle.__drizzle_migrations (hash, created_at) values ('newer', ${newer})`;
    const taken = await backup();
    await fx.temp.sql`delete from drizzle.__drizzle_migrations where created_at = ${newer}`;
    await fx.db.insert(socialPosts).values({ mainText: "present" });
    fx.clock.advance(HOUR);
    await unchanged(await doImport(onServer(taken.name!)), "newer version");
  });

  it("when nobody in it could manage the Studio", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    await fx.db.update(members).set({ status: "suspended" }).where(eq(members.id, fx.ownerId));
    const taken = await backup();
    await fx.db.update(members).set({ status: "active" }).where(eq(members.id, fx.ownerId));
    await fx.db.insert(socialPosts).values({ mainText: "present" });
    fx.clock.advance(HOUR);
    await unchanged(await doImport(onServer(taken.name!)), "no Owner");
  });

  it("when the bucket takes no files", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const taken = await backup();
    await fx.db.insert(socialPosts).values({ mainText: "present" });
    fx.files.clear();
    fx.clock.advance(HOUR);
    const store = { ...fx.run.store!, put: () => Promise.reject(new Error("The bucket is full.")) };
    const result = await doImport(onServer(taken.name!), { ...fx.run, store });
    fx.files.set("media/one.png", "picture");
    await unchanged(result, "The bucket is full.");
  });
});

describe("asking for an import", () => {
  it("needs the word, a real backup, and a Studio that does nothing else", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const taken = await backup();
    const ask = (source: ImportSource, word = "RESTORE") => requestImport(fx.run, fx.owner, source, word);
    expect(await ask(onServer(taken.name!), "restore")).toMatchObject({
      status: 422,
      message: expect.stringContaining("RESTORE"),
    });
    expect(await ask(onServer("studio-20200101-000000"))).toMatchObject({ status: 422 });
    await startExecution(fx.db, { trigger: "manual" });
    expect(await ask(onServer(taken.name!))).toMatchObject({ status: 409 });
    await fx.db.delete(backupExecutions);
    expect(await ask(onServer(taken.name!))).toMatchObject({ ok: true });
    expect(await ask(onServer(taken.name!))).toMatchObject({ status: 409 });
    expect(await startExecution(fx.db, { trigger: "manual" })).toMatchObject({ ok: false });
    expect(await backupTick(fx.run)).toBeNull();
  });

  it("reads no file outside the backup folder, not even through a link, and nothing that is no backup", async () => {
    const outside = join(tmpdir(), `outside-${hash()}.dump`);
    await writeFile(outside, "PGDMP and more");
    await symlink(outside, join(fx.run.dir, "link.dump"));
    await writeFile(join(fx.run.dir, "notes.dump"), "just text");
    const check = (path: string) => checkSource(fx.run, { from: "server", path });
    for (const path of ["../outside.dump", outside, "link.dump", "none.dump", ""])
      await expect(check(path), path).rejects.toThrow("There is no file");
    await expect(check("notes.dump")).rejects.toThrow("no backup of the Studio");
    const text = new Blob(["just text"]);
    await expect(receiveUpload(fx.run, text.stream(), text.size)).rejects.toThrow("no backup of the Studio");
    await expect(receiveUpload(fx.run, text.stream(), 1e18)).rejects.toThrow("not enough free space");
    expect(await readdir(join(fx.run.dir, "imports"))).toEqual([]);
    await rm(outside);
  });

  it("does not follow a link inside an archive of somebody else", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const taken = await backup();
    const made = await mkdtemp(join(tmpdir(), "studio-made-"));
    const secret = join(made, "secret.txt");
    await writeFile(secret, "PGDMP private");
    for (const folder of ["postgres", "media/manifests", "media/objects"])
      await mkdir(join(made, folder), { recursive: true });
    await copyFile(join(fx.run.dir, "postgres", `${taken.name}.dump`), join(made, "postgres/studio-x.dump"));
    await writeFile(
      join(made, "media/manifests/studio-x.manifest.json"),
      JSON.stringify({ objects: [{ key: "leak.txt", size: 13, contentType: "text/plain" }] }),
    );
    await symlink(secret, join(made, "media/objects/leak.txt"));
    execFileSync("tar", ["-czf", join(fx.run.dir, "made.tar.gz"), "-C", made, "postgres", "media"]);
    fx.clock.advance(HOUR);
    const result = await doImport({ from: "server", path: "made.tar.gz" });
    expect(result).toMatchObject({
      state: "failed",
      message: expect.stringContaining("no backup of the Studio"),
    });
    expect([...fx.files.keys()]).toEqual(["media/one.png"]);
    await rm(made, { recursive: true });
  });

  it("drops an import no worker took, one whose worker stopped, and uploads of the day before", async (ctx) => {
    if (!fx.tools) return ctx.skip();
    const taken = await backup();
    const ask = () => requestImport(fx.run, fx.owner, onServer(taken.name!), "RESTORE", fx.clock.now);
    await ask();
    fx.clock.advance(3 * 60_000);
    expect(await claimImport(fx.db, fx.run.dir, fx.clock.now)).toBeNull();
    expect((await readImport(fx.db))!.message).toMatch(/No worker/);
    await ask();
    expect(await claimImport(fx.db, fx.run.dir, fx.clock.now)).toMatchObject({ state: "running" });
    expect(await claimImport(fx.db, fx.run.dir, fx.clock.now)).toBeNull();
    expect((await readImport(fx.db))!.message).toMatch(/worker stopped/);
    await mkdir(join(fx.run.dir, "imports"), { recursive: true });
    await writeFile(join(fx.run.dir, "imports", "left"), "x");
    await dropOldUploads(fx.run.dir, Date.now() + 23 * HOUR);
    expect(await readdir(join(fx.run.dir, "imports"))).toEqual(["left"]);
    await dropOldUploads(fx.run.dir, Date.now() + 25 * HOUR);
    expect(await readdir(join(fx.run.dir, "imports"))).toEqual([]);
  });
});
