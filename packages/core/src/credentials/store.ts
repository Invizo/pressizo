import { eq } from "drizzle-orm";
import { record } from "../activity/record";
import { SecretDecryptError, type SecretBox } from "../crypto/secrets";
import type { Db } from "../db/client";
import { connectionCredentials } from "../db/schema";
import { GROUP_DEFS, type CredentialGroup } from "./groups";

/**
 * The encrypted credential store. SERVER SIDE ONLY: `get` returns secrets, so nothing that reaches a
 * browser (page props, route responses, logs, the activity log) may be built from it. Pages and
 * routes use `status`, which never carries a secret.
 *
 * Permission is NOT checked here: callers (routes, actions) must first pass the guard for
 * "workspace.setup" (Owner only), see `guardRequest(request, "workspace.setup")` in apps/web.
 */
export type CredentialValues = Record<string, string>;

/** Who changed it, for the activity log. */
export type CredentialActor = {
  memberId: string | null;
  email?: string | null;
  name?: string | null;
  ip?: string | null;
};

export type StoredGet =
  | { state: "set"; values: CredentialValues; updatedAt: Date }
  /** Nothing stored for this group. */
  | { state: "none" }
  /** Something is stored but the current key cannot open it (key replaced). Treat as not set up and ask for the values again. */
  | { state: "unreadable"; updatedAt: Date };

/** What a browser may know. No secret, ever. */
export type StoredStatus = {
  group: CredentialGroup;
  state: "set" | "none" | "unreadable";
  updatedAt: Date | null;
  /** Non-secret fields (client id, app id) for display. Secret fields are only listed in `secretsSet`. */
  display: Record<string, string>;
  /** Names of secret fields that have a value, so a form can show "Saved". */
  secretsSet: string[];
};

export type SaveResult =
  | { ok: true }
  | { ok: false; code: "missing_field" | "unknown_field" | "too_long"; field: string; message: string };

export interface CredentialStore {
  get(group: CredentialGroup): Promise<StoredGet>;
  /**
   * Replaces the group's values. Every required field must be non-empty after trimming, unless
   * `keepExisting` is set, in which case an empty field keeps its stored value.
   */
  save(
    group: CredentialGroup,
    values: Record<string, unknown>,
    actor: CredentialActor,
    options?: { keepExisting?: boolean },
  ): Promise<SaveResult>;
  /** Removes the group. Returns false if nothing was stored. */
  clear(group: CredentialGroup, actor: CredentialActor): Promise<boolean>;
  status(group: CredentialGroup): Promise<StoredStatus>;
  /** Drops the short read cache (after a change made through another instance, or in tests). */
  invalidate(): void;
}

const MAX_VALUE = 8_000;
/** Reads are cached briefly so a page does not decrypt the same group many times; save and clear drop it. */
const CACHE_MS = 5_000;

export function createCredentialStore(deps: {
  db: Db;
  box: SecretBox;
  now?: () => number;
  cacheMs?: number;
}): CredentialStore {
  const now = deps.now ?? Date.now;
  const cacheMs = deps.cacheMs ?? CACHE_MS;
  const cache = new Map<CredentialGroup, { at: number; value: StoredGet }>();

  async function read(group: CredentialGroup): Promise<StoredGet> {
    const hit = cache.get(group);
    if (hit && now() - hit.at < cacheMs) return hit.value;
    const [row] = await deps.db
      .select()
      .from(connectionCredentials)
      .where(eq(connectionCredentials.group, group));
    let value: StoredGet;
    if (!row) value = { state: "none" };
    else {
      try {
        value = {
          state: "set",
          values: deps.box.decryptJson<CredentialValues>(row.valuesEnc),
          updatedAt: row.updatedAt,
        };
      } catch (error) {
        if (!(error instanceof SecretDecryptError) && !(error instanceof SyntaxError)) throw error;
        value = { state: "unreadable", updatedAt: row.updatedAt };
      }
    }
    cache.set(group, { at: now(), value });
    return value;
  }

  const store: CredentialStore = {
    get: read,
    invalidate: () => cache.clear(),

    async save(group, input, actor, options = {}) {
      const def = GROUP_DEFS[group];
      const known = new Set(def.fields.map((f) => f.field));
      for (const key of Object.keys(input)) {
        if (!known.has(key)) {
          return {
            ok: false,
            code: "unknown_field",
            field: key,
            message: `"${key}" is not a setting of this connection.`,
          };
        }
      }
      const existing = options.keepExisting ? await read(group) : { state: "none" as const };
      const kept = existing.state === "set" ? existing.values : {};
      const values: CredentialValues = {};
      for (const f of def.fields) {
        const raw = input[f.field];
        const typed = typeof raw === "string" ? raw.trim() : "";
        const value = typed || kept[f.field] || "";
        if (value.length > MAX_VALUE) {
          return { ok: false, code: "too_long", field: f.field, message: `${f.label} is too long.` };
        }
        if (!value) {
          if (f.required) {
            return {
              ok: false,
              code: "missing_field",
              field: f.field,
              message: `${f.label} is missing. Nothing was saved.`,
            };
          }
          continue;
        }
        values[f.field] = value;
      }
      const sealed = deps.box.encryptJson(values);
      await deps.db
        .insert(connectionCredentials)
        .values({ group, valuesEnc: sealed, updatedBy: actor.memberId })
        .onConflictDoUpdate({
          target: connectionCredentials.group,
          set: { valuesEnc: sealed, updatedBy: actor.memberId, updatedAt: new Date() },
        });
      cache.delete(group);
      await audit(deps.db, "credentials.saved", group, actor);
      return { ok: true };
    },

    async clear(group, actor) {
      const removed = await deps.db
        .delete(connectionCredentials)
        .where(eq(connectionCredentials.group, group))
        .returning({ group: connectionCredentials.group });
      cache.delete(group);
      if (removed.length === 0) return false;
      await audit(deps.db, "credentials.cleared", group, actor);
      return true;
    },

    async status(group) {
      const got = await read(group);
      const base = { group, display: {} as Record<string, string>, secretsSet: [] as string[] };
      if (got.state === "none") return { ...base, state: "none", updatedAt: null };
      if (got.state === "unreadable") return { ...base, state: "unreadable", updatedAt: got.updatedAt };
      for (const f of GROUP_DEFS[group].fields) {
        const value = got.values[f.field];
        if (!value) continue;
        if (f.secret) base.secretsSet.push(f.field);
        else base.display[f.field] = value;
      }
      return { ...base, state: "set", updatedAt: got.updatedAt };
    },
  };
  return store;
}

/** The entry names who, which group and when. It never carries a value (record() would strip one anyway). */
async function audit(db: Db, action: string, group: CredentialGroup, actor: CredentialActor) {
  await record(db, {
    action,
    memberId: actor.memberId,
    actorEmail: actor.email ?? null,
    actorName: actor.name ?? null,
    targetType: "credentials",
    targetId: group,
    targetLabel: GROUP_DEFS[group].label,
    ip: actor.ip ?? null,
    details: { group },
  });
}
