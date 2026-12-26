import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activityLog, backupStorages, media } from "../db/schema";
import { createBackupFixture, type BackupFixture, type TestBucket } from "../testing/backup-fixture";
import { readBackupSettings } from "./settings";
import {
  listStorages,
  PRIVATE_MESSAGE,
  removeStorage,
  saveStorage,
  storageById,
  storageProblem,
  validateDueStorages,
} from "./storages";

let fx: BackupFixture;
let good: TestBucket;
beforeAll(async () => {
  fx = await createBackupFixture();
  good = await fx.bucket();
});
afterAll(() => fx?.close());

const save = (form: Record<string, unknown>, id: string | null = null) =>
  saveStorage(fx.run, fx.owner, id, form);
const saved = async (form: Record<string, unknown>, id: string | null = null) => {
  const result = await save(form, id);
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.storage;
};

describe("S3 storages", () => {
  it("saves a storage that listed its objects, selects it, and never gives the keys back", async () => {
    const { region: _, ...form } = good.form;
    // Region, port and folder are left as they are, as for Cloudflare R2.
    const storage = await saved({ ...form, name: "Offsite", region: "auto", path: "/team/" });
    expect(storage).toMatchObject({ name: "Offsite", region: "auto", path: "team", usable: true });
    expect((await readBackupSettings(fx.db, fx.run.start)).storageIds).toEqual([storage.id]);

    const row = (await storageById(fx.db, storage.id))!;
    expect(row.keysEnc).toMatch(/^v1:/);
    const log = await fx.db.select().from(activityLog).where(eq(activityLog.action, "backup.storage_added"));
    for (const shown of [storage, await listStorages(fx.db), log])
      for (const secret of [form.accessKey!, form.secretKey!, row.keysEnc])
        expect(JSON.stringify(shown)).not.toContain(secret);
    expect(await good.keys()).toEqual([]);
  });

  it("keeps the present keys when they are left empty, and checks the storage again", async () => {
    const [storage] = await listStorages(fx.db);
    const form = { ...good.form, path: "team", accessKey: "", secretKey: "" };
    expect(await saved({ ...form, name: "R2" }, storage!.id)).toMatchObject({ name: "R2", usable: true });
    expect(await save({ ...form, secretKey: "only-one" }, storage!.id)).toMatchObject({
      fields: { accessKey: "Enter the access key." },
    });
  });

  it("names a bucket that does not exist, saves nothing and creates no bucket", async () => {
    const form = { ...good.form, name: "Typo", bucket: `${good.name}-typo` };
    for (const _ of [1, 2]) {
      const result = await save(form);
      expect(result).toMatchObject({ ok: false, status: 422 });
      expect(JSON.stringify(result)).toContain(
        `The bucket ${form.bucket} does not exist there (NoSuchBucket)`,
      );
    }
    expect((await listStorages(fx.db)).map((s) => s.name)).not.toContain("Typo");
  });

  it("says that the key was refused", async () => {
    const result = await save({ ...good.form, name: "Wrong key", secretKey: "not-the-secret-key" });
    expect(result).toMatchObject({
      fields: { accessKey: expect.stringMatching(/^The key was refused \(.+\)/) },
    });
  });

  it("refuses the bucket of the uploaded files, also under another address", async () => {
    const own = await fx.bucket(fx.run.media.bucket);
    const reason = expect.stringMatching(/bucket of the uploaded files/);
    expect(await save({ ...own.form, name: "Same" })).toMatchObject({ fields: { bucket: reason } });
    const [file] = await fx.db
      .insert(media)
      .values({ storageKey: "media/known.png", fileName: "known.png", mimeType: "image/png", sizeBytes: 5 })
      .returning();
    await own.put("media/known.png", "12345");
    const other = {
      ...own.form,
      name: "Same",
      host: own.form.host === "localhost" ? "127.0.0.1" : "localhost",
    };
    expect(await save(other)).toMatchObject({ fields: { bucket: reason } });
    await fx.db.delete(media).where(eq(media.id, file!.id));
  });

  it("refuses an address inside the network for a public Studio, before any request", async () => {
    const run = { ...fx.run, appUrl: "https://studio.example.com" };
    for (const host of [
      "127.0.0.1",
      "10.0.0.5",
      "100.64.0.1",
      "2130706433",
      "169.254.169.254",
      "s3.internal",
      "localhost",
    ])
      expect(
        await saveStorage(run, fx.owner, null, {
          ...good.form,
          name: "Inside",
          protocol: "https",
          port: "",
          host,
        }),
        host,
      ).toMatchObject({ fields: { host: PRIVATE_MESSAGE } });
    expect(
      await saveStorage(run, fx.owner, null, { ...good.form, name: "Plain", host: "s3.example.com" }),
    ).toMatchObject({
      fields: { protocol: expect.stringContaining("https") },
    });
    // A public name that leads inside is refused when it is looked up, at every connection.
    const row = { ...(await fx.db.select().from(backupStorages))[0]!, host: "localtest.me" };
    const refused = Object.assign(new Error("private address"), { code: "EPRIVATE" });
    expect(storageProblem(refused, row)).toEqual({ field: "host", message: PRIVATE_MESSAGE });
  });

  it("asks for what is missing, and for the host without https://", async () => {
    expect(await save({ host: "https://s3.example.com/x", port: "70000", path: "../up" })).toMatchObject({
      fields: {
        name: expect.any(String),
        host: expect.stringContaining("without https://"),
        port: expect.any(String),
        path: expect.any(String),
        bucket: expect.any(String),
        accessKey: expect.any(String),
        secretKey: expect.any(String),
      },
    });
    expect(await save({ ...good.form, name: "R2" })).toMatchObject({
      fields: { name: "This name is in use." },
    });
  });

  it("validates every hour, so a storage that works again is usable without anybody doing something", async () => {
    const [row] = await fx.db.select().from(backupStorages);
    const now = fx.clock.now;
    await fx.db.update(backupStorages).set({ bucket: `${good.name}-gone` });
    expect(await validateDueStorages(fx.run, new Date(now.getTime() + 30 * 60_000))).toBe(0);
    const later = (hours: number) => new Date(now.getTime() + hours * 3600_000 + 1000);
    expect(await validateDueStorages(fx.run, later(1))).toBe(1);
    expect(await listStorages(fx.db)).toMatchObject([
      { usable: false, lastError: expect.stringContaining("does not exist") },
    ]);
    await fx.db.update(backupStorages).set({ bucket: row!.bucket });
    await validateDueStorages(fx.run, later(2));
    expect(await listStorages(fx.db)).toMatchObject([{ usable: true, lastError: null }]);
  });

  it("forgets a storage and its key, and switches S3 off when it was the only one selected", async () => {
    const [storage] = await listStorages(fx.db);
    expect(await removeStorage(fx.run, fx.owner, storage!.id)).toMatchObject({ ok: true });
    expect(await listStorages(fx.db)).toEqual([]);
    expect(await readBackupSettings(fx.db, fx.run.start)).toMatchObject({ s3Enabled: false, storageIds: [] });
    expect(await removeStorage(fx.run, fx.owner, storage!.id)).toMatchObject({ status: 404 });
  });
});
