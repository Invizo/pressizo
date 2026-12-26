import { and, desc, eq, inArray } from "drizzle-orm";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { aiConnections, aiKeys } from "../db/schema";
import { SecretDecryptError, type SecretBox } from "../crypto/secrets";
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
 * only ever read back by `readKey` for the same person; nothing here returns it.
 */
export async function connectAi(
  deps: AiDeps,
  actor: Actor,
  provider: unknown,
  rawKey: unknown,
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
    const values = { credentialEnc: sealed, checkedAt, chosenAt: checkedAt };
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
    details: { provider: AI_PROVIDERS[provider].name },
  });
  return { ok: true, checkedAt };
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
  connected: { provider: AiProviderId; checkedAt: Date; model: string | null }[];
};

export async function ownKeys(deps: Pick<AiDeps, "db" | "envModel">, memberId: string): Promise<OwnKeys> {
  const rows = await deps.db
    .select({ provider: aiKeys.provider, checkedAt: aiKeys.checkedAt, model: aiKeys.model })
    .from(aiKeys)
    .where(eq(aiKeys.memberId, memberId))
    .orderBy(desc(aiKeys.chosenAt), aiKeys.provider);
  const connected = rows.flatMap(({ provider, checkedAt, model }) =>
    isAiProviderId(provider) ? [{ provider, checkedAt, model: fixedModel(deps, provider) ?? model }] : [],
  );
  return { inUse: connected[0]?.provider ?? null, connected };
}

/** The same for the editors, without dates: what a suggestion is asked from and what else could be chosen. */
export async function aiUse(deps: Pick<AiDeps, "db" | "envModel">, memberId: string): Promise<AiUse> {
  const { inUse, connected } = await ownKeys(deps, memberId);
  return {
    provider: inUse,
    model: connected[0]?.model ?? null,
    connected: connected.map((c) => c.provider),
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

/**
 * The only place a stored key is opened. The caller passes the id of the signed-in member, never an id
 * taken from a request, so one person's key cannot be used for another.
 */
export async function readKey(
  deps: Pick<AiDeps, "db" | "box">,
  memberId: string,
  provider: AiProviderId,
): Promise<KeyRead> {
  const [row] = await deps.db
    .select({ enc: aiKeys.credentialEnc })
    .from(aiKeys)
    .where(keyOf(memberId, provider));
  if (!row) return { ok: false, code: "not_connected" };
  try {
    return { ok: true, key: deps.box.decrypt(row.enc) };
  } catch (error) {
    if (error instanceof SecretDecryptError) return { ok: false, code: "unreadable" };
    throw error;
  }
}
