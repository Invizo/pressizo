import { and, count, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { record } from "../activity/record";
import { lockApp } from "../apps/lock";
import { hmac, randomToken, safeEqual } from "../auth/hash";
import type { Db } from "../db/client";
import { apps, settings, websiteKeys } from "../db/schema";
import { checkDays, checkName, DAY_MS } from "../tools/limits";
import { UUID, type ToolActor } from "../tools/tokens";
import { keyNumbers, type KeyNumbers } from "./usage";

/**
 * Keys of websites. A key reads the visible posts of one app and acts for nobody. It is shown once; the database holds
 * a keyed hash and the last four characters.
 */

export const WEBSITE_KEY_PREFIX = "ivz_web_";
export const REQUESTS_A_MINUTE = [60, 120, 600] as const;
export const MOST_A_MINUTE = 600;
const PAUSED_KEY = "website.paused";

const RANDOM_CHARS = 43;
const TAG_BYTES = 16;
const SHAPE = /^ivz_web_[A-Za-z0-9_-]{65}$/;

const tagOf = (secret: string, random: string): string =>
  Buffer.from(hmac(secret, "website-key-tag", random), "hex")
    .subarray(0, TAG_BYTES)
    .toString("base64url");

/** Its own purpose, so no other token of the Studio can pass as a website's key. */
export const hashWebsiteKey = (secret: string, key: string): string => hmac(secret, "website-key", key);

function makeKey(secret: string): string {
  const random = randomToken(32);
  return `${WEBSITE_KEY_PREFIX}${random}${tagOf(secret, random)}`;
}

/** Whether this Studio made the key at some time. Known from the key itself, so a made-up one never costs a query. */
export function isOwnKey(secret: string, key: string): boolean {
  if (!SHAPE.test(key)) return false;
  const rest = key.slice(WEBSITE_KEY_PREFIX.length);
  return safeEqual(tagOf(secret, rest.slice(0, RANDOM_CHARS)), rest.slice(RANDOM_CHARS));
}

export type KeyDeps = { db: Db; secret: string; appUrl: string; now?: () => Date };
const nowOf = (deps: Pick<KeyDeps, "now">): Date => deps.now?.() ?? new Date();

/** A key travels with every request, so it needs https, unless the Studio only runs on this computer. */
export function keysAreSafeAt(appUrl: string): boolean {
  const { protocol, hostname } = new URL(appUrl);
  return (
    protocol === "https:" ||
    /^(localhost|127(\.\d+){3}|\[::1\])$/.test(hostname) ||
    hostname.endsWith(".localhost")
  );
}

export const KEY_MESSAGES = {
  https:
    "The Studio's own address does not start with https, so anybody on the way could read the key. Set up https first, then make the key.",
  app: "Choose one of your apps.",
  perMinute: "Choose 60, 120 or 600 requests a minute.",
  gone: "That key was not found. It may have been ended already.",
} as const;

export type KeyField = "name" | "app" | "perMinute" | "days";
export type KeyFailure = { ok: false; status: number; code: string; message: string; field?: KeyField };
export type KeyView = {
  id: string;
  name: string;
  app: string;
  appName: string;
  lastFour: string;
  perMinute: number;
  createdAt: Date;
  /** null for a key without a last day. */
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  /** Past its last day. Only an Owner's "End key" takes it off the list. */
  expired: boolean;
  numbers: KeyNumbers;
};

const about = (actor: ToolActor) => ({
  memberId: actor.memberId,
  actorEmail: actor.email,
  actorName: actor.name,
  ip: actor.ip,
});

/** Keys that nobody has ended and that have no last day or are not past it. */
export const keyWorks = (now: Date) =>
  and(isNull(websiteKeys.endedAt), or(isNull(websiteKeys.expiresAt), gt(websiteKeys.expiresAt, now)));

/** The caller has checked "workspace.setup". `days: null` makes a key without a last day; leaving it out is refused. */
export async function createWebsiteKey(
  deps: KeyDeps,
  actor: ToolActor,
  input: { name?: unknown; app?: unknown; perMinute?: unknown; days?: unknown },
): Promise<{ ok: true; id: string; name: string; key: string } | KeyFailure> {
  const refuse = (field: KeyField, message: string): KeyFailure => ({
    ok: false,
    status: 400,
    code: "invalid_input",
    message,
    field,
  });
  if (!keysAreSafeAt(deps.appUrl))
    return { ok: false, status: 409, code: "https_needed", message: KEY_MESSAGES.https };
  const name = checkName(input.name, "key");
  if (!name.ok) return refuse("name", name.message);
  const perMinute = REQUESTS_A_MINUTE.find((n) => n === input.perMinute);
  if (!perMinute) return refuse("perMinute", KEY_MESSAGES.perMinute);
  const days = input.days === null ? null : checkDays(input.days);
  if (days && !days.ok) return refuse("days", days.message);
  if (typeof input.app !== "string") return refuse("app", KEY_MESSAGES.app);
  const slug = input.app;
  const at = nowOf(deps);
  const key = makeKey(deps.secret);
  return deps.db.transaction(async (tx) => {
    if (!(await lockApp(tx, slug))) return refuse("app", KEY_MESSAGES.app);
    const expiresAt = days && new Date(at.getTime() + days.value * DAY_MS);
    const [made] = await tx
      .insert(websiteKeys)
      .values({
        name: name.value,
        appSlug: slug,
        keyHash: hashWebsiteKey(deps.secret, key),
        lastFour: key.slice(-4),
        perMinute,
        expiresAt,
        createdBy: actor.memberId,
        createdAt: at,
      })
      .returning({ id: websiteKeys.id });
    await record(tx, {
      action: "website.key_created",
      ...about(actor),
      targetType: "website_key",
      targetId: made!.id,
      targetLabel: name.value,
      appSlug: slug,
      details: { perMinute, endsAt: expiresAt?.toISOString() ?? null },
    });
    return { ok: true, id: made!.id, name: name.value, key } as const;
  });
}

/** Keys that nobody has ended, newest first, with what they were used for. */
export async function listWebsiteKeys(deps: Pick<KeyDeps, "db" | "now">): Promise<KeyView[]> {
  const at = nowOf(deps);
  const rows = await deps.db
    .select({ key: websiteKeys, appName: apps.name })
    .from(websiteKeys)
    .innerJoin(apps, eq(apps.slug, websiteKeys.appSlug))
    .where(isNull(websiteKeys.endedAt))
    .orderBy(desc(websiteKeys.createdAt), websiteKeys.id);
  const numbers = await keyNumbers(
    deps.db,
    rows.map((r) => r.key.id),
    at,
  );
  return rows.map(({ key: k, appName }) => ({
    id: k.id,
    name: k.name,
    app: k.appSlug,
    appName,
    lastFour: k.lastFour,
    perMinute: k.perMinute,
    createdAt: k.createdAt,
    expiresAt: k.expiresAt,
    lastUsedAt: k.lastUsedAt,
    expired: k.expiresAt !== null && k.expiresAt <= at,
    numbers: numbers.get(k.id) ?? { answered: 0, refused: 0, refusedLastHour: 0 },
  }));
}

/** Of every app, or of one. */
export async function countWorkingKeys(db: Pick<Db, "$count">, now: Date, app?: string): Promise<number> {
  return db.$count(
    websiteKeys,
    and(keyWorks(now), app === undefined ? undefined : eq(websiteKeys.appSlug, app)),
  );
}

/** How many working keys each app has. An app without one is not in the answer. */
export async function workingKeysByApp(db: Pick<Db, "select">, now: Date): Promise<Map<string, number>> {
  const rows = await db
    .select({ app: websiteKeys.appSlug, keys: count() })
    .from(websiteKeys)
    .where(keyWorks(now))
    .groupBy(websiteKeys.appSlug);
  return new Map(rows.map((r) => [r.app, r.keys]));
}

/** Ends a key for good, from its next request on. */
export async function endWebsiteKey(
  deps: Pick<KeyDeps, "db" | "now">,
  actor: ToolActor,
  id: string,
): Promise<{ ok: true } | KeyFailure> {
  const gone: KeyFailure = { ok: false, status: 404, code: "not_found", message: KEY_MESSAGES.gone };
  if (!UUID.test(id)) return gone;
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(websiteKeys)
      .set({ endedAt: nowOf(deps) })
      .where(and(eq(websiteKeys.id, id), isNull(websiteKeys.endedAt)))
      .returning();
    if (!row) return gone;
    await record(tx, {
      action: "website.key_ended",
      ...about(actor),
      targetType: "website_key",
      targetId: row.id,
      targetLabel: row.name,
      appSlug: row.appSlug,
    });
    return { ok: true } as const;
  });
}

const pausedValue = sql<boolean>`coalesce((select ${settings.value} = 'true'::jsonb from ${settings} where ${settings.key} = ${PAUSED_KEY}), false)`;

export async function websiteAccessPaused(db: Pick<Db, "execute">): Promise<boolean> {
  const [row] = await db.execute<{ paused: boolean }>(sql`select ${pausedValue} as paused`);
  return row!.paused;
}

/** Stops or lets through every website and every picture. Keys stay as they are. */
export async function pauseWebsiteAccess(db: Db, actor: ToolActor, paused: boolean): Promise<void> {
  await db.transaction(async (tx) => {
    const changed = await tx
      .insert(settings)
      .values({ key: PAUSED_KEY, value: paused, updatedBy: actor.memberId })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: paused, updatedBy: actor.memberId, updatedAt: new Date() },
        setWhere: sql`${settings.value} <> ${JSON.stringify(paused)}::jsonb`,
      })
      .returning({ inserted: sql<boolean>`xmax = 0` });
    // Resuming what was never paused is no change either.
    if (changed.length === 0 || (changed[0]!.inserted && !paused)) return;
    await record(tx, { action: paused ? "website.paused" : "website.resumed", ...about(actor) });
  });
}

/** A backup from before the pause does not end it: whoever paused had a reason that an older state knows nothing of. */
export async function keepWebsitePause(before: Pick<Db, "execute">, db: Pick<Db, "insert">): Promise<void> {
  if (!(await websiteAccessPaused(before))) return;
  await db
    .insert(settings)
    .values({ key: PAUSED_KEY, value: true })
    .onConflictDoUpdate({ target: settings.key, set: { value: true } });
}

export type FoundKey = { id: string; app: string; perMinute: number; paused: boolean };

/** The key and the pause, in one query. Null for a key that was ended or is past its last day. */
export async function findWebsiteKey(
  db: Pick<Db, "select">,
  hash: string,
  now: Date,
): Promise<FoundKey | null> {
  const [row] = await db
    .select({
      id: websiteKeys.id,
      app: websiteKeys.appSlug,
      perMinute: websiteKeys.perMinute,
      paused: pausedValue,
    })
    .from(websiteKeys)
    .where(and(eq(websiteKeys.keyHash, hash), keyWorks(now)));
  return row ?? null;
}
