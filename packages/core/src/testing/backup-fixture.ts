import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CreateBucketCommand, ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3";
import { createSecretBox } from "../crypto/secrets";
import { s3Client } from "../media/storage";
import { createAuthFixture, type AuthFixture } from "./auth-fixture";
import { testStorageConfig } from "./env";
import { pgToolsMatch } from "./pg-tools";
import type { RunnerDeps } from "../backup/execute";
import type { BackupStore } from "../backup/run";
import type { BackupActor } from "../backup/settings";

/** For tests: a Studio with an Owner, files in memory, a backup folder and the local S3 server to send backups to. */
export type BackupFixture = AuthFixture & {
  run: RunnerDeps;
  owner: BackupActor;
  files: Map<string, string>;
  /** False when pg_dump is older than the server. */
  tools: boolean;
  bucket: (name?: string) => Promise<TestBucket>;
};
export type TestBucket = {
  name: string;
  form: Record<string, string>;
  keys: () => Promise<string[]>;
  put: (key: string, text: string) => Promise<void>;
};

export async function createBackupFixture(): Promise<BackupFixture> {
  const fx = await createAuthFixture();
  const dir = await mkdtemp(join(tmpdir(), "studio-backup-"));
  const cfg = testStorageConfig(`studio-media-${randomBytes(4).toString("hex")}`);
  const client = s3Client(cfg, cfg.endpoint);
  const url = new URL(cfg.endpoint);
  const files = new Map([["media/one.png", "picture"]]);
  const store: BackupStore = {
    list: async () => [...files].map(([key, text]) => ({ key, size: Buffer.byteLength(text) })),
    read: async (key) => ({ bytes: Buffer.from(files.get(key)!), contentType: "image/png" }),
    put: async (key, bytes) => void files.set(key, bytes.toString()),
  };
  return {
    ...fx,
    files,
    tools: await pgToolsMatch(fx.temp.sql),
    owner: { memberId: fx.ownerId, email: "owner@example.com", name: "", ip: null },
    run: {
      db: fx.db,
      databaseUrl: fx.temp.url,
      dir,
      store,
      box: createSecretBox({ current: 1, keys: { 1: randomBytes(32) } }),
      mailer: fx.mailer,
      // A Studio on this computer, so that the local S3 server may be used.
      appUrl: "http://localhost:3010",
      media: cfg,
      start: { zone: "Europe/Berlin", retentionDays: 30, now: () => fx.clock.now },
      retryDelays: [1, 1],
    },
    async bucket(name = `studio-backup-${randomBytes(4).toString("hex")}`) {
      await client.send(new CreateBucketCommand({ Bucket: name }));
      return {
        name,
        form: {
          name,
          protocol: "http",
          host: url.hostname,
          port: url.port,
          bucket: name,
          region: cfg.region,
          accessKey: cfg.accessKeyId,
          secretKey: cfg.secretAccessKey,
        },
        keys: async () =>
          ((await client.send(new ListObjectsV2Command({ Bucket: name }))).Contents ?? []).map((o) => o.Key!),
        put: async (Key, Body) => void (await client.send(new PutObjectCommand({ Bucket: name, Key, Body }))),
      };
    },
    async close() {
      await fx.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
