import { jsonResponse } from "../auth/http";
import type { ResolvedSession } from "../auth/sessions";
import { readJsonBody } from "../rbac/roles-http";
import { AI_PROVIDERS, isImageProviderId } from "./catalogue";
import { type AiDeps, usableKey } from "./connection";
import { actorOf, unknownProvider } from "./http";
import { AiError } from "./provider";
import { NO_STORE, refused } from "./replies";
import { readImageModels, setImageModel } from "./settings";

/**
 * The picture model of the provider in `?provider=` and the models to choose from, listed with the key the Owner writes
 * with, their own or the team's. Without one they type an id.
 */
export async function handlePictureModel(
  deps: AiDeps,
  session: ResolvedSession,
  request: Request,
): Promise<Response> {
  const provider = new URL(request.url).searchParams.get("provider");
  if (!isImageProviderId(provider)) return unknownProvider();
  const { name } = AI_PROVIDERS[provider];
  const api = deps.providers[provider].images;
  const key = api ? await usableKey(deps, session.member.id, provider) : null;
  let available: string[] | null = null;
  let availableNote: string | null = null;
  if (!api || !key?.ok) {
    availableNote = `Connect a key for ${name} to list the models it can use, or type a model id.`;
  } else {
    try {
      available = await api.listModels(key.key);
    } catch (error) {
      if (!(error instanceof AiError)) throw error;
      availableNote = `The model list could not be loaded. ${error.message}`;
    }
  }
  const model = (await readImageModels(deps.db))[provider];
  return jsonResponse(200, { model, available, availableNote }, NO_STORE);
}

export async function handlePictureModelChange(
  deps: AiDeps,
  session: ResolvedSession,
  request: Request,
  ip: string | null,
): Promise<Response> {
  const { provider, model } = await readJsonBody(request);
  if (!isImageProviderId(provider)) return unknownProvider();
  if (typeof model !== "string" || !(await setImageModel(deps.db, actorOf(session, ip), provider, model)))
    return refused(422, "model_malformed", "Enter a model id such as the ones the provider lists.");
  return jsonResponse(200, { model: model.trim() || null }, NO_STORE);
}
