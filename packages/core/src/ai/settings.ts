import { eq, inArray } from "drizzle-orm";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { settings } from "../db/schema";
import {
  AI_PROVIDERS,
  IMAGE_PROVIDER_IDS,
  isImageProviderId,
  isModelId,
  type ImageProviderId,
} from "./catalogue";
import type { Actor, UsableKeys } from "./connection";

/**
 * The model that makes cover pictures, one per provider, picked by an Owner for everyone. The model for writing is each
 * person's own choice and stands with their key (connection.ts).
 */
const keyFor = (provider: ImageProviderId) => `ai.image_model.${provider}`;

/** The picture model of every provider that can make pictures. Null where none is chosen: it makes none then. */
export type ImageModelSettings = Record<ImageProviderId, string | null>;

export async function readImageModels(db: Pick<Db, "select">): Promise<ImageModelSettings> {
  const rows = await db
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(inArray(settings.key, IMAGE_PROVIDER_IDS.map(keyFor)));
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  const one = (provider: ImageProviderId) => {
    const value = stored.get(keyFor(provider));
    return typeof value === "string" && value ? value : null;
  };
  return Object.fromEntries(IMAGE_PROVIDER_IDS.map((id) => [id, one(id)])) as ImageModelSettings;
}

export type CoverProvider = { provider: ImageProviderId; hasModel: boolean };

/**
 * The provider a person's cover pictures come from: of those they can use, the one used last that has a picture
 * model, else the one used last. Null when none of their providers makes pictures.
 */
export function coverProvider(
  keys: Pick<UsableKeys, "connected">,
  models: ImageModelSettings,
): CoverProvider | null {
  const able = keys.connected.flatMap(({ provider }) =>
    isImageProviderId(provider) ? [{ provider, hasModel: models[provider] !== null }] : [],
  );
  return able.find((p) => p.hasModel) ?? able[0] ?? null;
}

/** The Owner's choice for one provider. An empty value clears it. False when the value is no model id. */
export async function setImageModel(
  db: Db,
  actor: Actor,
  provider: ImageProviderId,
  value: string,
): Promise<boolean> {
  const model = value.trim();
  if (model && !isModelId(model)) return false;
  const key = keyFor(provider);
  if (!model) await db.delete(settings).where(eq(settings.key, key));
  else {
    await db
      .insert(settings)
      .values({ key, value: model, updatedBy: actor.memberId })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: model, updatedBy: actor.memberId, updatedAt: new Date() },
      });
  }
  await record(db, {
    action: "ai.image_model_changed",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    ip: actor.ip,
    details: { provider: AI_PROVIDERS[provider].name, model: model || null },
  });
  return true;
}
