import { open } from "node:fs/promises";
import { join } from "node:path";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  UploadPartCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { isSafeKey, type Stored } from "./plan";
import { folders, readManifest, type BackupObject } from "./run";

/**
 * A backup in a bucket. The layout is the one of the backup folder, below `<path>/studio-backups`, so that a downloaded
 * bucket can be restored like the folder:
 *   postgres/studio-<stamp>.dump
 *   media/objects/<key>                           sent once, shared by all backups that list it
 *   media/manifests/studio-<stamp>.manifest.json  written last: with it the copy is complete
 */
export type Bucket = { client: S3Client; bucket: string; root: string };
type Options = { signal?: AbortSignal };

/** Above this size a file is sent in parts, which one failed part does not start over. */
const PART_BYTES = 16 * 1024 * 1024;
const MAX_PARTS = 9_000;

export const rootIn = (path: string) => (path ? `${path}/studio-backups` : "studio-backups");
export const dumpKey = (b: Bucket, name: string) => `${b.root}/postgres/${name}.dump`;
const manifestKey = (b: Bucket, name: string) => `${b.root}/media/manifests/${name}.manifest.json`;
const objectKey = (b: Bucket, key: string) => `${b.root}/media/objects/${key}`;

async function list(b: Bucket, prefix: string, { signal }: Options = {}): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  let token: string | undefined;
  do {
    const page = await b.client.send(
      new ListObjectsV2Command({ Bucket: b.bucket, Prefix: prefix, ContinuationToken: token }),
      { abortSignal: signal },
    );
    for (const o of page.Contents ?? []) if (o.Key) found.set(o.Key.slice(prefix.length), o.Size ?? 0);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return found;
}

export async function sizeOf(b: Bucket, key: string, { signal }: Options = {}): Promise<number | null> {
  try {
    const head = await b.client.send(new HeadObjectCommand({ Bucket: b.bucket, Key: key }), {
      abortSignal: signal,
    });
    return head.ContentLength ?? null;
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
    throw error;
  }
}

async function send(b: Bucket, key: string, file: string, type: string, signal?: AbortSignal): Promise<void> {
  const target = { Bucket: b.bucket, Key: key };
  const options = { abortSignal: signal };
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    const read = async (from: number, length: number) => {
      const bytes = Buffer.alloc(length);
      await handle.read(bytes, 0, length, from);
      return bytes;
    };
    if (size <= PART_BYTES) {
      await b.client.send(
        new PutObjectCommand({ ...target, Body: await read(0, size), ContentType: type }),
        options,
      );
      return;
    }
    const { UploadId } = await b.client.send(
      new CreateMultipartUploadCommand({ ...target, ContentType: type }),
      options,
    );
    try {
      const step = Math.max(PART_BYTES, Math.ceil(size / MAX_PARTS));
      const parts: { ETag: string | undefined; PartNumber: number }[] = [];
      for (let from = 0; from < size; from += step) {
        const PartNumber = parts.length + 1;
        const Body = await read(from, Math.min(step, size - from));
        const { ETag } = await b.client.send(
          new UploadPartCommand({ ...target, UploadId, PartNumber, Body }),
          options,
        );
        parts.push({ ETag, PartNumber });
      }
      await b.client.send(
        new CompleteMultipartUploadCommand({ ...target, UploadId, MultipartUpload: { Parts: parts } }),
        options,
      );
    } catch (error) {
      // Unfinished parts cost storage and are not listed as objects.
      await b.client.send(new AbortMultipartUploadCommand({ ...target, UploadId })).catch(() => {});
      throw error;
    }
  } finally {
    await handle.close();
  }
}

/** Sends one file. An answer that got lost is no failure: when the object has its full size, it is there. */
async function put(b: Bucket, key: string, file: string, size: number, type: string, signal?: AbortSignal) {
  try {
    await send(b, key, file, type, signal);
  } catch (error) {
    if (signal?.aborted || (await sizeOf(b, key).catch(() => null)) !== size) throw error;
  }
}

/** Sends one local backup. What is there already is not sent again, so a second try goes on where the first one ended. */
export async function uploadBackup(
  b: Bucket,
  dir: string,
  name: string,
  { signal }: Options = {},
): Promise<{ files: number }> {
  const d = folders(dir);
  const manifest = await readManifest(dir, name);
  const there = await list(b, `${b.root}/media/objects/`, { signal });
  let files = 0;
  for (const o of manifest ?? []) {
    if (!isSafeKey(o.key) || there.get(o.key) === o.size) continue;
    await put(b, objectKey(b, o.key), join(d.objects, o.key), o.size, o.contentType, signal);
    files += 1;
  }
  const own: [string, string, string][] = [
    [dumpKey(b, name), join(d.dumps, `${name}.dump`), "application/octet-stream"],
  ];
  if (manifest)
    own.push([manifestKey(b, name), join(d.manifests, `${name}.manifest.json`), "application/json"]);
  for (const [key, file, type] of own) {
    const handle = await open(file, "r");
    const { size } = await handle.stat().finally(() => handle.close());
    await put(b, key, file, size, type, signal);
    if ((await sizeOf(b, key, { signal })) !== size)
      throw new Error("The copy in the bucket is not complete.");
  }
  return { files };
}

export async function readObject(b: Bucket, key: string): Promise<Buffer> {
  const out = await b.client.send(new GetObjectCommand({ Bucket: b.bucket, Key: key }));
  return Buffer.from(await out.Body!.transformToByteArray());
}

/** The files a backup in the bucket needs, or null when it has none or is not there. */
export async function manifestIn(b: Bucket, name: string): Promise<BackupObject[] | null> {
  if ((await sizeOf(b, manifestKey(b, name))) === null) return null;
  const body = JSON.parse((await readObject(b, manifestKey(b, name))).toString("utf8")) as {
    objects: BackupObject[];
  };
  return body.objects;
}

export const readFileOf = (b: Bucket, key: string): Promise<Buffer> => readObject(b, objectKey(b, key));

/** Of the named backups, those the bucket holds, with what each takes up. */
export async function backupsIn(b: Bucket, names: string[]): Promise<Stored[]> {
  const dumps = await list(b, `${b.root}/postgres/`);
  const found: Stored[] = [];
  for (const name of names) {
    const dumpBytes = dumps.get(`${name}.dump`);
    if (dumpBytes !== undefined) found.push({ name, dumpBytes, files: (await manifestIn(b, name)) ?? [] });
  }
  return found;
}

/**
 * Removes the named backups and the files only they needed. Files are looked up in the manifests of the backups that
 * go, so nothing the Studio did not write is ever touched. The manifest goes last: a removal that was cut off can be
 * repeated.
 */
export async function removeFromBucket(b: Bucket, names: string[]): Promise<void> {
  const going = new Set(names);
  const manifests = await list(b, `${b.root}/media/manifests/`);
  const needed = new Set<string>();
  const unneeded = new Set<string>();
  for (const file of manifests.keys()) {
    const name = file.replace(/\.manifest\.json$/, "");
    if (name === file) continue;
    for (const o of (await manifestIn(b, name)) ?? []) (going.has(name) ? unneeded : needed).add(o.key);
  }
  const remove = (Key: string) => b.client.send(new DeleteObjectCommand({ Bucket: b.bucket, Key }));
  for (const name of names) await remove(dumpKey(b, name));
  for (const key of unneeded) if (!needed.has(key) && isSafeKey(key)) await remove(objectKey(b, key));
  for (const name of names) await remove(manifestKey(b, name));
}

export const LINK_SECONDS = 15 * 60;

/** A link to the database dump that ends after 15 minutes. */
export const linkToDump = (b: Bucket, name: string): Promise<string> =>
  getSignedUrl(
    b.client,
    new GetObjectCommand({
      Bucket: b.bucket,
      Key: dumpKey(b, name),
      ResponseContentDisposition: `attachment; filename="${name}.dump"`,
    }),
    { expiresIn: LINK_SECONDS },
  );
