import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NoSuchBucket } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuthFixture, type AuthFixture } from "../testing/auth-fixture";
import { createTempDatabase, type TempDatabase } from "../testing/database";
import { pgToolsMatch } from "../testing/pg-tools";
import { media, members } from "../db/schema";
import { createDb } from "../db/client";
import { restoreBackup } from "./restore";
import { listBackups, pruneLocal, runBackup, type BackupStore } from "./run";

function memoryStore(initial: Record<string, { text: string; type: string }>) {
  const objects = new Map(Object.entries(initial));
  const store: BackupStore & { objects: typeof objects; reads: string[] } = {
    objects,
    reads: [],
    async list() {
      return [...objects].map(([key, v]) => ({ key, size: Buffer.byteLength(v.text) }));
    },
    async read(key) {
      store.reads.push(key);
      const v = objects.get(key)!;
      return { bytes: Buffer.from(v.text), contentType: v.type };
    },
    async put(key, bytes, type) {
      objects.set(key, { text: bytes.toString(), type });
    },
  };
  return store;
}

let fx: AuthFixture;
let target: TempDatabase;
let dir: string;
let skip = true;

beforeAll(async () => {
  fx = await createAuthFixture();
  skip = !(await pgToolsMatch(fx.temp.sql));
  dir = await mkdtemp(join(tmpdir(), "studio-backup-"));
});
afterAll(async () => {
  await fx?.close();
  await target?.drop();
  await rm(dir, { recursive: true, force: true });
});

describe("backup and restore", () => {
  it("backs up database and bucket, copies each object once, then restores into an empty database", async (ctx) => {
    if (skip) return ctx.skip();
    const store = memoryStore({
      "media/gridora/one.png": { text: "png-bytes-1", type: "image/png" },
      "media/gridora/two.pdf": { text: "pdf-bytes", type: "application/pdf" },
    });
    const day1 = new Date("2027-01-10T02:30:00.000Z");
    const first = await runBackup({
      databaseUrl: fx.temp.url,
      dir,
      store,
      now: () => day1,
    });
    expect(first).toMatchObject({ name: "studio-20270110-023000", objects: 2, objectsCopied: 2 });
    expect(first.dumpBytes).toBeGreaterThan(1000);
    expect(first.sizeBytes).toBe(first.dumpBytes + "png-bytes-1".length + "pdf-bytes".length);

    store.objects.set("media/gridora/three.png", { text: "png-bytes-3", type: "image/png" });
    store.reads.length = 0;
    const second = await runBackup({
      databaseUrl: fx.temp.url,
      dir,
      store,
      now: () => new Date("2027-01-11T02:30:00.000Z"),
    });
    expect(second).toMatchObject({ objects: 3, objectsCopied: 1 });
    expect(store.reads).toEqual(["media/gridora/three.png"]);

    // Restore into an empty database and an empty bucket.
    target = await createTempDatabase();
    const empty = memoryStore({});
    const restored = await restoreBackup({ databaseUrl: target.url, dir, store: empty });
    expect(restored.objectsRestored).toBe(3);
    expect([...empty.objects.keys()].sort()).toEqual([
      "media/gridora/one.png",
      "media/gridora/three.png",
      "media/gridora/two.pdf",
    ]);
    expect(empty.objects.get("media/gridora/two.pdf")).toEqual({
      text: "pdf-bytes",
      type: "application/pdf",
    });
    const handle = createDb(target.url, 2);
    const rows = await handle.db.select({ email: members.email }).from(members);
    expect(rows.map((r) => r.email)).toEqual(["owner@example.com"]);
    await handle.sql.end({ timeout: 1 });
    const queue = await target.sql`select to_regclass('pgboss.job') as t`;
    expect(queue[0]!.t).toBeNull();
  }, 60_000);

  it("removes dumps, manifests and objects older than the retention, and keeps the rest", async (ctx) => {
    if (skip) return ctx.skip();
    const store = memoryStore({ "media/a.png": { text: "a", type: "image/png" } });
    const old = await mkdtemp(join(tmpdir(), "studio-backup-old-"));
    try {
      await runBackup({
        databaseUrl: fx.temp.url,
        dir: old,
        store,
        now: () => new Date("2027-01-01T02:30:00Z"),
      });
      store.objects.delete("media/a.png");
      store.objects.set("media/b.png", { text: "b", type: "image/png" });
      await runBackup({
        databaseUrl: fx.temp.url,
        dir: old,
        store,
        now: () => new Date("2027-02-15T02:30:00Z"),
      });
      const limits = { count: 0, days: 30, gigabytes: 0 };
      expect(await pruneLocal(old, limits, new Date("2027-02-15T02:31:00Z"))).toEqual([
        "studio-20270101-023000",
      ]);
      const left = await listBackups(old);
      expect(left.dumps).toHaveLength(1);
      expect(left.manifests).toHaveLength(1);
      expect(await readdir(join(old, "media", "objects", "media"))).toEqual(["b.png"]);
    } finally {
      await rm(old, { recursive: true, force: true });
    }
  }, 60_000);

  it("a failed dump leaves earlier backups alone and no partial file", async (ctx) => {
    if (skip) return ctx.skip();
    const keep = await mkdtemp(join(tmpdir(), "studio-backup-fail-"));
    try {
      await runBackup({
        databaseUrl: fx.temp.url,
        dir: keep,
        store: null,
        now: () => new Date("2027-01-01T02:30:00Z"),
      });
      const broken = fx.temp.url.replace(/\/[^/]+$/, "/does_not_exist");
      await expect(
        runBackup({
          databaseUrl: broken,
          dir: keep,
          store: null,
          now: () => new Date("2027-03-01T02:30:00Z"),
        }),
      ).rejects.toThrow(/pg_dump failed/);
      expect(await readdir(join(keep, "postgres"))).toHaveLength(1);
      expect((await stat(join(keep, "postgres"))).isDirectory()).toBe(true);
    } finally {
      await rm(keep, { recursive: true, force: true });
    }
  }, 60_000);

  /** The Studio creates its bucket at the first upload, so a new installation has none on its first nights. */
  const storeWithoutBucket: BackupStore = {
    ...memoryStore({}),
    async list() {
      throw new NoSuchBucket({ message: "The specified bucket does not exist", $metadata: {} });
    },
  };

  it("succeeds before the first upload, when there is no bucket yet and no file in the database", async (ctx) => {
    if (skip) return ctx.skip();
    const fresh = await mkdtemp(join(tmpdir(), "studio-backup-fresh-"));
    try {
      const result = await runBackup({
        databaseUrl: fx.temp.url,
        dir: fresh,
        store: storeWithoutBucket,
      });
      expect(result).toMatchObject({ objects: 0, objectsCopied: 0 });
      expect((await listBackups(fresh)).dumps).toEqual([result.dump]);
      expect((await listBackups(fresh)).manifests).toEqual([result.manifest]);
    } finally {
      await rm(fresh, { recursive: true, force: true });
    }
  }, 60_000);

  it("fails when the bucket is missing but the database lists files, so a wrong bucket name is noticed", async (ctx) => {
    if (skip) return ctx.skip();
    const wrong = await mkdtemp(join(tmpdir(), "studio-backup-wrong-"));
    const handle = createDb(fx.temp.url, 1);
    try {
      await handle.db
        .insert(media)
        .values({ storageKey: "media/lost.png", fileName: "lost.png", mimeType: "image/png", sizeBytes: 4 });
      await expect(
        runBackup({ databaseUrl: fx.temp.url, dir: wrong, store: storeWithoutBucket }),
      ).rejects.toThrow("The specified bucket does not exist");
      // A dump without its files is no backup, so nothing of this run is left to be taken for one.
      expect(await listBackups(wrong)).toEqual({ dumps: [], manifests: [] });
      expect(await readdir(join(wrong, "postgres"))).toEqual([]);
    } finally {
      await handle.db.delete(media);
      await handle.sql.end({ timeout: 1 });
      await rm(wrong, { recursive: true, force: true });
    }
  }, 60_000);
});
