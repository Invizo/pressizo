import { and, arrayContains, desc, eq, inArray, sql } from "drizzle-orm";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { aiConnections, aiKeys, members, roles } from "../db/schema";
import { SecretDecryptError, type SecretBox } from "../crypto/secrets";
import { effectivePermissions, type GuardSession } from "../rbac/authorize";
import type { Permission } from "../rbac/permissions";
import { AI_PROVIDERS, isAiProviderId, type AiProviderId, type AiUse } from "./catalogue";
import { cleanKey, maskKey } from "./key";
import { AI_KEY_MESSAGES, AiError } from "./provider";
import type { AiProviders } from "./providers";

export type AiDeps = {
  db: Db;
  box: SecretBox;
  providers: AiProviders;
  /** AI_MODEL: where the server sets it, OpenAI's model is that one for everybody. */
  envModel?: string | undefined;
};

export type Actor = { memberId: string; email: string; name: string; ip: string | null };

/** Who may connect a provider, and share its key for as long as they may. */
const CONNECT: Permission = "ai.connect";
export const mayConnectAi = (session: GuardSession): boolean =>
  effectivePermissions(session).includes(CONNECT);

export type ConnectResult =
  | { ok: true; checkedAt: Date }
  | {
      ok: false;
      status: number;
      code: "provider_unknown" | "key_malformed" | AiErrorCode;
      message: string;
    };

type AiErrorCode = AiError["kind"];

const STATUS: Record<AiErrorCode, number> = {
  invalid_key: 422,
  no_credit: 422,
  not_allowed: 422,
  rate_limited: 429,
  timeout: 504,
  unreachable: 502,
  model_unavailable: 422,
  rejected: 422,
  cut_off: 502,
  empty: 502,
};

/** The table of the version before never keeps an OpenAI key that its person replaced or removed. */
const forgetOldCopy = (db: Pick<Db, "delete">, memberId: string, provider: AiProviderId) =>
  provider === "openai" ? db.delete(aiConnections).where(eq(aiConnections.memberId, memberId)) : undefined;

const keyOf = (memberId: string, provider: AiProviderId) =>
  and(eq(aiKeys.memberId, memberId), eq(aiKeys.provider, provider));

/**
 * Saves a person's own key for a provider after that provider accepted it, and uses this provider from now on. A key
 * the provider rejects, or a check that could not be made, stores nothing. The key is sealed with the secret box and
 * only ever read back by `openKey`; nothing here returns it. `shared` lets the team write with it. Left out, a key that
 * is replaced stays as it was, and a new one is not shared.
 */
export async function connectAi(
  deps: AiDeps,
  actor: Actor,
  provider: unknown,
  rawKey: unknown,
  shared?: boolean,
): Promise<ConnectResult> {
  if (!isAiProviderId(provider)) {
    return {
      ok: false,
      status: 422,
      code: "provider_unknown",
      message: "Choose one of the listed providers.",
    };
  }
  const { name } = AI_PROVIDERS[provider];
  const key = typeof rawKey === "string" ? cleanKey(rawKey) : null;
  if (!key) {
    return {
      ok: false,
      status: 422,
      code: "key_malformed",
      message: "Paste the whole key, without spaces or line breaks.",
    };
  }
  try {
    await deps.providers[provider].check(key);
  } catch (error) {
    if (error instanceof AiError) {
      const message = AI_KEY_MESSAGES[error.kind]?.(name) ?? error.message;
      return { ok: false, status: STATUS[error.kind], code: error.kind, message };
    }
    throw error;
  }
  const checkedAt = new Date();
  const sealed = deps.box.encrypt(key);
  await deps.db.transaction(async (tx) => {
    const values = {
      credentialEnc: sealed,
      checkedAt,
      chosenAt: checkedAt,
      ...(shared === undefined ? {} : { shared }),
    };
    await tx
      .insert(aiKeys)
      .values({ memberId: actor.memberId, provider, ...values })
      .onConflictDoUpdate({
        target: [aiKeys.memberId, aiKeys.provider],
        set: { ...values, updatedAt: checkedAt },
      });
    await forgetOldCopy(tx, actor.memberId, provider);
  });
  await record(deps.db, {
    action: "ai.connected",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    targetType: "member",
    targetId: actor.memberId,
    ip: actor.ip,
    details: { provider: AI_PROVIDERS[provider].name, ...(shared === undefined ? {} : { shared }) },
  });
  return { ok: true, checkedAt };
}

/** Lets the team write with the person's own key, or takes that back. False when they have no key for the provider. */
export async function shareAi(
  deps: Pick<AiDeps, "db">,
  actor: Actor,
  provider: AiProviderId,
  shared: boolean,
): Promise<boolean> {
  const [before] = await deps.db
    .select({ shared: aiKeys.shared })
    .from(aiKeys)
    .where(keyOf(actor.memberId, provider));
  if (!before) return false;
  if (before.shared === shared) return true;
  await deps.db.update(aiKeys).set({ shared, updatedAt: new Date() }).where(keyOf(actor.memberId, provider));
  await record(deps.db, {
    action: shared ? "ai.shared" : "ai.unshared",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    targetType: "member",
    targetId: actor.memberId,
    ip: actor.ip,
    details: { provider: AI_PROVIDERS[provider].name },
  });
  return true;
}

/** Uses a provider the person has a key for, with a model when one is given. False when they have no key for it. */
export async function chooseAi(
  deps: Pick<AiDeps, "db">,
  memberId: string,
  provider: AiProviderId,
  model?: string,
): Promise<boolean> {
  const chosen = await deps.db
    .update(aiKeys)
    .set({ chosenAt: new Date(), ...(model === undefined ? {} : { model }) })
    .where(keyOf(memberId, provider))
    .returning({ provider: aiKeys.provider });
  return chosen.length > 0;
}

/** Removes the person's own key for a provider. Does nothing, and logs nothing, when there is none. */
export async function disconnectAi(
  deps: Pick<AiDeps, "db">,
  actor: Actor,
  provider: AiProviderId,
): Promise<boolean> {
  const removed = await deps.db.transaction(async (tx) => {
    await forgetOldCopy(tx, actor.memberId, provider);
    return tx.delete(aiKeys).where(keyOf(actor.memberId, provider)).returning({ provider: aiKeys.provider });
  });
  if (removed.length === 0) return false;
  await record(deps.db, {
    action: "ai.disconnected",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    targetType: "member",
    targetId: actor.memberId,
    ip: actor.ip,
    details: { provider: AI_PROVIDERS[provider].name },
  });
  return true;
}

/** What a person (or an Owner looking at someone else) may see: connected or not, never the key. */
export async function connectionStates(
  db: Pick<Db, "select">,
  memberIds: string[],
): Promise<Map<string, boolean>> {
  const out = new Map(memberIds.map((id) => [id, false]));
  if (memberIds.length === 0) return out;
  const rows = await db
    .select({ id: aiKeys.memberId })
    .from(aiKeys)
    .where(inArray(aiKeys.memberId, memberIds));
  for (const row of rows) out.set(row.id, true);
  return out;
}

export type OwnKeys = {
  /** The provider suggestions come from: the one connected or picked last. */
  inUse: AiProviderId | null;
  /** Every provider the person has a key for, the one in use first. Never the keys. */
  connected: { provider: AiProviderId; checkedAt: Date; model: string | null; shared: boolean }[];
};

export async function ownKeys(deps: Pick<AiDeps, "db" | "envModel">, memberId: string): Promise<OwnKeys> {
  const rows = await deps.db
    .select({
      provider: aiKeys.provider,
      checkedAt: aiKeys.checkedAt,
      model: aiKeys.model,
      shared: aiKeys.shared,
    })
    .from(aiKeys)
    .where(eq(aiKeys.memberId, memberId))
    .orderBy(desc(aiKeys.chosenAt), aiKeys.provider);
  const connected = rows.flatMap(({ provider, checkedAt, model, shared }) =>
    isAiProviderId(provider)
      ? [{ provider, checkedAt, model: fixedModel(deps, provider) ?? model, shared }]
      : [],
  );
  return { inUse: connected[0]?.provider ?? null, connected };
}

/**
 * The keys that are shared with the team, one per provider, the one in use first. A key counts only while its person is
 * active and their role may connect providers. An Owner's comes before those of others, then the one chosen last.
 */
async function sharedKeys(db: Pick<Db, "select">) {
  const rows = await db
    .select({
      provider: aiKeys.provider,
      model: aiKeys.model,
      enc: aiKeys.credentialEnc,
      name: members.name,
      email: members.email,
    })
    .from(aiKeys)
    .innerJoin(members, eq(members.id, aiKeys.memberId))
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(
      and(eq(aiKeys.shared, true), eq(members.status, "active"), arrayContains(roles.permissions, [CONNECT])),
    )
    .orderBy(
      sql`${roles.builtInKey} is not distinct from 'owner' desc`,
      desc(aiKeys.chosenAt),
      aiKeys.provider,
    );
  const seen = new Set<string>();
  return rows.flatMap(({ provider, ...row }) => {
    if (!isAiProviderId(provider) || seen.has(provider)) return [];
    seen.add(provider);
    return [{ provider, ...row }];
  });
}

export type TeamKeys = { provider: AiProviderId; model: string | null; by: string }[];

/** What the team writes with, for the Settings page: the providers, their models and who connected them. */
export async function teamKeys(deps: Pick<AiDeps, "db" | "envModel">): Promise<TeamKeys> {
  return (await sharedKeys(deps.db)).map((k) => ({
    provider: k.provider,
    model: fixedModel(deps, k.provider) ?? k.model,
    by: k.name || k.email,
  }));
}

export type UsableKeys = {
  inUse: AiProviderId | null;
  connected: { provider: AiProviderId; model: string | null }[];
  /** They are the team's, because the person has none of their own. */
  team: boolean;
};

/** The keys a person writes with: their own when they have any, else the team's. */
export async function usableKeys(
  deps: Pick<AiDeps, "db" | "envModel">,
  memberId: string,
): Promise<UsableKeys> {
  const own = await ownKeys(deps, memberId);
  if (own.inUse) return { ...own, team: false };
  const connected = await teamKeys(deps);
  return { inUse: connected[0]?.provider ?? null, connected, team: connected.length > 0 };
}

/** The same for the editors: what a suggestion is asked from and what else could be chosen. */
export async function aiUse(deps: Pick<AiDeps, "db" | "envModel">, session: GuardSession): Promise<AiUse> {
  const { inUse, connected, team } = await usableKeys(deps, session.member.id);
  return {
    provider: inUse,
    model: connected[0]?.model ?? null,
    connected: connected.map((c) => c.provider),
    team,
    mayConnect: mayConnectAi(session),
  };
}

/** AI_MODEL is from the time OpenAI was the only provider, so it is OpenAI's model only. */
export const fixedModel = (deps: Pick<AiDeps, "envModel">, provider: AiProviderId): string | null =>
  (provider === "openai" && deps.envModel) || null;

/** The person's own keys, masked, for their own Settings page. Null for a key that can no longer be read. */
export async function ownMasks(
  deps: Pick<AiDeps, "db" | "box">,
  memberId: string,
): Promise<Partial<Record<AiProviderId, string | null>>> {
  const { connected } = await ownKeys(deps, memberId);
  const masks = await Promise.all(
    connected.map(async ({ provider }) => {
      const read = await readKey(deps, memberId, provider);
      return [provider, read.ok ? maskKey(read.key) : null] as const;
    }),
  );
  return Object.fromEntries(masks);
}

export type KeyRead = { ok: true; key: string } | { ok: false; code: "not_connected" | "unreadable" };

/** The only place a stored key is opened. */
function openKey(deps: Pick<AiDeps, "box">, sealed: string): KeyRead {
  try {
    return { ok: true, key: deps.box.decrypt(sealed) };
  } catch (error) {
    if (error instanceof SecretDecryptError) return { ok: false, code: "unreadable" };
    throw error;
  }
}

/** A person's own key. The caller passes the id of the signed-in member, never an id taken from a request. */
export async function readKey(
  deps: Pick<AiDeps, "db" | "box">,
  memberId: string,
  provider: AiProviderId,
): Promise<KeyRead> {
  const [row] = await deps.db
    .select({ enc: aiKeys.credentialEnc })
    .from(aiKeys)
    .where(keyOf(memberId, provider));
  return row ? openKey(deps, row.enc) : { ok: false, code: "not_connected" };
}

/** `team`: it is, or would be, the team's key. `model`: the one chosen for it. */
export type UsableKey = KeyRead & { team: boolean; model: string | null };

/**
 * The key a call for this person is made with: their own, or the team's when they have none at all. Like `readKey` it
 * takes the id of the signed-in member. Whether they may use AI is the guard's question, before this one.
 */
export async function usableKey(
  deps: Pick<AiDeps, "db" | "box" | "envModel">,
  memberId: string,
  provider: AiProviderId,
): Promise<UsableKey> {
  const own = await ownKeys(deps, memberId);
  if (own.inUse) {
    const model = own.connected.find((c) => c.provider === provider)?.model ?? null;
    return { ...(await readKey(deps, memberId, provider)), model, team: false };
  }
  const shared = await sharedKeys(deps.db);
  const row = shared.find((k) => k.provider === provider);
  if (!row) return { ok: false, code: "not_connected", team: shared.length > 0, model: null };
  return { ...openKey(deps, row.enc), model: fixedModel(deps, provider) ?? row.model, team: true };
}

/** The model a call is made with. Somebody who writes with the team's key gets the team's model, whatever they ask for. */
export const modelFor = (
  deps: Pick<AiDeps, "envModel">,
  provider: AiProviderId,
  key: Extract<UsableKey, { ok: true }>,
  asked: string | undefined,
): string | null => fixedModel(deps, provider) ?? (key.team ? key.model : (asked ?? key.model));
