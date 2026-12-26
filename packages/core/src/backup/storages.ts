import { lookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { asc, count, eq, isNull, lte } from "drizzle-orm";
import { record } from "../activity/record";
import type { SecretBox } from "../crypto/secrets";
import type { Db } from "../db/client";
import { backupCopies, backupStorages, media } from "../db/schema";
import type { StorageConfig } from "../media/storage";
import { isPublicHttps } from "../net/public-address";
import { isPublicIp } from "../tools/oauth/addresses";
import { rootIn, sizeOf, type Bucket } from "./bucket";
import { isIdle, withBackupLock } from "./lock";
import { isSafeKey } from "./plan";
import {
  BACKUP_KEY,
  putSetting,
  readBackupSettings,
  type BackupActor,
  type BackupStart,
  type FieldErrors,
} from "./settings";

export type StorageDeps = {
  db: Db;
  box: SecretBox;
  /** Decides whether an address inside the network is allowed: only for a Studio that is not public itself. */
  appUrl: string;
  /** Where the Studio keeps its uploaded files. Backups must not go there. */
  media: StorageConfig;
  start: BackupStart;
};

export type StorageRow = typeof backupStorages.$inferSelect;
/** What a browser sees. There is no field for the keys. */
export type StorageView = Omit<StorageRow, "keysEnc" | "createdAt" | "updatedAt"> & { copies: number };
type Address = Pick<StorageRow, "protocol" | "host" | "port" | "path" | "bucket" | "region">;
type Keys = { accessKey: string; secretKey: string };

const PRIVATE = "EPRIVATE";
export const PRIVATE_MESSAGE = "This address leads to this machine or a private network.";

/** Looks a name up and refuses it when any of its addresses is not on the public internet, at every connection. */
const publicOnly: LookupFunction = (host, options, callback) =>
  lookup(host, { ...options, all: true }, (error, addresses) => {
    const refused =
      error ??
      (addresses.length === 0 || addresses.some((a) => !isPublicIp(a.address))
        ? Object.assign(new Error("private address"), { code: PRIVATE })
        : null);
    if (refused) callback(refused, "", 0);
    else if (options.all) callback(null, addresses);
    else callback(null, addresses[0]!.address, addresses[0]!.family);
  });

const addressOf = (s: Pick<Address, "protocol" | "host" | "port">) =>
  `${s.protocol}://${s.host}${s.port ? `:${s.port}` : ""}`;

/** Judged in the form a connection uses: 2130706433 is 127.0.0.1, and an address is never looked up again. */
function isPublicHost(host: string): boolean {
  if (!isPublicHttps(`https://${host}`)) return false;
  const { hostname } = new URL(`https://${host}`);
  return isIP(hostname) === 0 || isPublicIp(hostname);
}

export const localAllowed = (appUrl: string) => !isPublicHttps(appUrl);

function open(address: Address, keys: Keys, appUrl: string): Bucket {
  const anywhere = localAllowed(appUrl);
  const agent = { keepAlive: true, maxSockets: 8, ...(anywhere ? {} : { lookup: publicOnly }) };
  const client = new S3Client({
    endpoint: addressOf(address),
    region: address.region,
    forcePathStyle: true,
    maxAttempts: 2,
    credentials: { accessKeyId: keys.accessKey, secretAccessKey: keys.secretKey },
    // As in media/storage.ts: newer defaults add checksum headers some S3 compatible servers do not accept.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    requestHandler: {
      connectionTimeout: 10_000,
      socketTimeout: 60_000,
      httpAgent: new http.Agent(agent),
      httpsAgent: new https.Agent(agent),
    },
  });
  return { client, bucket: address.bucket, root: rootIn(address.path) };
}

export const openStorage = (deps: Pick<StorageDeps, "box" | "appUrl">, row: StorageRow): Bucket =>
  open(row, deps.box.decryptJson<Keys>(row.keysEnc), deps.appUrl);

const KEY_ERRORS =
  /^(AccessDenied|Forbidden|InvalidAccessKeyId|SignatureDoesNotMatch|Unauthorized|InvalidArgument|401|403)$/;
const REGION_ERRORS =
  /^(PermanentRedirect|AuthorizationHeaderMalformed|InvalidRegionName|IllegalLocationConstraint\w*)$/;

/** Why a storage refused, in words, with the code of the service, and which field it is about. */
export function storageProblem(
  error: unknown,
  s: Pick<Address, "bucket" | "host">,
): { field: "host" | "bucket" | "region" | "accessKey"; message: string } {
  const e = error as {
    name?: string;
    code?: string;
    message?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const status = e.$metadata?.httpStatusCode;
  const name = e.name && !/^(Error|Unknown\w*|AggregateError)$/.test(e.name) ? e.name : (e.code ?? "");
  if (e.code === PRIVATE) return { field: "host", message: PRIVATE_MESSAGE };
  if (name === "NoSuchBucket" || (status === 404 && !name))
    return { field: "bucket", message: `The bucket ${s.bucket} does not exist there (NoSuchBucket).` };
  if (REGION_ERRORS.test(name))
    return { field: "region", message: `The bucket is in another region (${name}).` };
  if (KEY_ERRORS.test(name) || status === 401 || status === 403)
    return { field: "accessKey", message: `The key was refused (${name || status}).` };
  // The SDK calls every broken connection a TimeoutError; the code of the system says what it was.
  if (status === undefined && e.code && e.code !== "ETIMEDOUT")
    return { field: "host", message: `${s.host} could not be reached (${e.code}).` };
  if (/Timeout|ETIMEDOUT/.test(name)) return { field: "host", message: `${s.host} did not answer in time.` };
  if (status === undefined && !name)
    return { field: "host", message: e.message ?? `${s.host} did not answer.` };
  return { field: "host", message: `${s.host} refused (${[name, status].filter(Boolean).join(", ")}).` };
}

async function answers(b: Bucket): Promise<void> {
  await b.client.send(new ListObjectsV2Command({ Bucket: b.bucket, MaxKeys: 1 }));
}

/** The same bucket under the same name, or under another address: then it holds a file only the Studio's own one has. */
async function isMediaBucket(deps: StorageDeps, address: Address, b: Bucket | null): Promise<boolean> {
  const hostOf = (url: string | null | undefined) => (url ? new URL(url).host : null);
  const host = new URL(addressOf(address)).host;
  if (address.bucket !== deps.media.bucket) return false;
  if ([deps.media.endpoint, deps.media.publicEndpoint].some((e) => hostOf(e) === host)) return true;
  if (!b) return false;
  const [file] = await deps.db.select().from(media).where(isNull(media.deletedAt)).limit(1);
  return !!file && (await sizeOf(b, file.storageKey).catch(() => null)) === file.sizeBytes;
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

function readForm(
  deps: StorageDeps,
  body: Record<string, unknown>,
  present: StorageRow | null,
): { fields: FieldErrors; name: string; description: string; address: Address; keys: Keys | null } {
  const fields: FieldErrors = {};
  const name = text(body.name);
  if (!name || name.length > 80) fields.name = "Enter a name of up to 80 characters.";
  const description = text(body.description).slice(0, 300);
  const protocol = text(body.protocol) || "https";
  const host = text(body.host).toLowerCase();
  if (!host) fields.host = "Enter the host.";
  else if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host))
    fields.host = "Enter the host only, without https:// and without a folder.";
  const port = text(body.port) === "" ? null : Number(text(body.port));
  if (port !== null && !(Number.isInteger(port) && port > 0 && port < 65_536))
    fields.port = "Enter a number from 1 to 65535.";
  const path = text(body.path).replace(/^\/+|\/+$/g, "");
  if (path && (!isSafeKey(path) || path.length > 300)) fields.path = "Enter a folder such as backups/studio.";
  const bucket = text(body.bucket);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,61}[A-Za-z0-9]$/.test(bucket))
    fields.bucket = "Enter the name of the bucket.";
  const region = text(body.region) || "auto";
  if (!/^[A-Za-z0-9-]{1,40}$/.test(region)) fields.region = "Enter a region such as eu-central-1 or auto.";
  const [accessKey, secretKey] = [text(body.accessKey), text(body.secretKey)];
  if (!present || accessKey || secretKey) {
    if (!accessKey) fields.accessKey = "Enter the access key.";
    if (!secretKey) fields.secretKey = "Enter the secret key.";
  }
  if (!fields.host && !localAllowed(deps.appUrl)) {
    if (protocol !== "https") fields.protocol = "A public Studio sends backups over https only.";
    if (!isPublicHost(host)) fields.host = PRIVATE_MESSAGE;
  } else if (protocol !== "https" && protocol !== "http") fields.protocol = "Choose https or http.";
  return {
    fields,
    name,
    description,
    address: { protocol, host, port, path, bucket, region },
    keys: accessKey ? { accessKey, secretKey } : null,
  };
}

const view = (
  { keysEnc: _k, createdAt: _c, updatedAt: _u, ...row }: StorageRow,
  copies = 0,
): StorageView => ({
  ...row,
  copies,
});

export async function listStorages(db: Db): Promise<StorageView[]> {
  const rows = await db.select().from(backupStorages).orderBy(asc(backupStorages.createdAt));
  const counts = await db
    .select({ id: backupCopies.storageId, n: count() })
    .from(backupCopies)
    .where(eq(backupCopies.ok, true))
    .groupBy(backupCopies.storageId);
  return rows.map((row) => view(row, counts.find((c) => c.id === row.id)?.n ?? 0));
}

export const storageById = async (db: Pick<Db, "select">, id: string): Promise<StorageRow | null> =>
  (await db.select().from(backupStorages).where(eq(backupStorages.id, id)))[0] ?? null;

export type StorageResult =
  | { ok: true; storage: StorageView }
  | { ok: false; status: 404 | 409 | 422; fields?: FieldErrors; message?: string };

const NOT_FOUND = { ok: false, status: 404, message: "This storage was removed already." } as const;
export const BUSY = {
  ok: false,
  status: 409,
  message: "A backup or an import is running. Try again when it has finished.",
} as const;

/** Adds a storage, or changes the one with this id. Only one that listed its objects is saved, and no bucket is created. */
export async function saveStorage(
  deps: StorageDeps,
  actor: BackupActor,
  id: string | null,
  body: Record<string, unknown>,
): Promise<StorageResult> {
  const present = id ? await storageById(deps.db, id) : null;
  if (id && !present) return NOT_FOUND;
  const form = readForm(deps, body, present);
  const refuse = (fields: FieldErrors) => ({ ok: false, status: 422, fields }) as const;
  if (Object.keys(form.fields).length > 0) return refuse(form.fields);
  const all = await listStorages(deps.db);
  if (all.some((s) => s.name === form.name && s.id !== id)) return refuse({ name: "This name is in use." });

  const place = (a: Address) => [a.host, a.port, a.path, a.bucket].join(" ");
  const kept = present ? (all.find((s) => s.id === present.id)?.copies ?? 0) : 0;
  if (present && kept > 0 && place(present) !== place(form.address))
    return refuse({
      bucket: `${kept === 1 ? "1 backup is" : `${kept} backups are`} at the present place. Add another storage for a new one.`,
    });

  const keys = form.keys ?? deps.box.decryptJson<Keys>(present!.keysEnc);
  const same = "This is the bucket of the uploaded files. A backup in the same place protects nothing.";
  if (await isMediaBucket(deps, form.address, null)) return refuse({ bucket: same });
  const bucket = open(form.address, keys, deps.appUrl);
  try {
    await answers(bucket);
    if (await isMediaBucket(deps, form.address, bucket)) return refuse({ bucket: same });
  } catch (error) {
    const { field, message } = storageProblem(error, form.address);
    return refuse({ [field]: `${message} Nothing was saved.` });
  } finally {
    bucket.client.destroy();
  }

  const now = deps.start.now?.() ?? new Date();
  const values = {
    name: form.name,
    description: form.description,
    ...form.address,
    keysEnc: deps.box.encryptJson(keys),
    usable: true,
    lastError: null,
    validatedAt: now,
    updatedAt: now,
  };
  return withBackupLock(deps.db, async (tx) => {
    const [row] = present
      ? await tx.update(backupStorages).set(values).where(eq(backupStorages.id, present.id)).returning()
      : await tx.insert(backupStorages).values(values).returning();
    if (!row) return NOT_FOUND;
    if (!present) {
      const { handledUntil: _, ...settings } = await readBackupSettings(tx, deps.start);
      await putSetting(
        tx,
        BACKUP_KEY,
        { ...settings, storageIds: [...settings.storageIds, row.id] },
        actor.memberId,
      );
    }
    await record(tx, {
      action: present ? "backup.storage_changed" : "backup.storage_added",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip,
      targetType: "backup_storage",
      targetId: row.id,
      targetLabel: row.name,
      details: { host: row.host, bucket: row.bucket },
    });
    return { ok: true as const, storage: view(row, kept) };
  });
}

/** Asks a storage for its objects and notes whether it answered. */
export async function validateStorage(
  deps: Pick<StorageDeps, "db" | "box" | "appUrl">,
  row: StorageRow,
  now = new Date(),
): Promise<StorageView> {
  let problem: string | null = null;
  try {
    const bucket = openStorage(deps, row);
    await answers(bucket).finally(() => bucket.client.destroy());
  } catch (error) {
    problem = storageProblem(error, row).message;
  }
  return noteStorage(deps.db, row, problem, now);
}

export async function noteStorage(
  db: Db,
  row: StorageRow,
  problem: string | null,
  now: Date,
): Promise<StorageView> {
  const [updated] = await db
    .update(backupStorages)
    .set({ usable: problem === null, lastError: problem, validatedAt: now })
    .where(eq(backupStorages.id, row.id))
    .returning();
  return view(updated ?? row);
}

const HOUR_MS = 3600_000;

/** Every storage whose last answer is an hour old, usable or not. */
export async function validateDueStorages(
  deps: Pick<StorageDeps, "db" | "box" | "appUrl">,
  now: Date,
): Promise<number> {
  const due = await deps.db
    .select()
    .from(backupStorages)
    .where(lte(backupStorages.validatedAt, new Date(now.getTime() - HOUR_MS)));
  for (const row of due) await validateStorage(deps, row, now);
  return due.length;
}

/** Forgets a storage and its key. The backups in the bucket stay there. */
export async function removeStorage(
  deps: StorageDeps,
  actor: BackupActor,
  id: string,
): Promise<StorageResult> {
  return withBackupLock(deps.db, async (tx) => {
    if (!(await isIdle(tx))) return BUSY;
    const [row] = await tx.delete(backupStorages).where(eq(backupStorages.id, id)).returning();
    if (!row) return NOT_FOUND;
    const { handledUntil: _, ...settings } = await readBackupSettings(tx, deps.start);
    const storageIds = settings.storageIds.filter((s) => s !== id);
    const s3Enabled = settings.s3Enabled && storageIds.length > 0;
    await putSetting(tx, BACKUP_KEY, { ...settings, storageIds, s3Enabled }, actor.memberId);
    await record(tx, {
      action: "backup.storage_removed",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip,
      targetType: "backup_storage",
      targetId: row.id,
      targetLabel: row.name,
      details: { host: row.host, bucket: row.bucket },
    });
    return { ok: true as const, storage: view(row) };
  });
}
