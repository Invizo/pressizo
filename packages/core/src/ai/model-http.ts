import { jsonResponse } from "../auth/http";
import type { ResolvedSession } from "../auth/sessions";
import { readJsonBody } from "../rbac/roles-http";
import { AI_PROVIDERS, isModelId, requestedProvider, type AiModelList } from "./catalogue";
import { type AiDeps, chooseAi, fixedModel, mayConnectAi, usableKey } from "./connection";
import { NOT_YOURS, ownKeysResponse, unknownProvider } from "./http";
import { AiError } from "./provider";
import { NO_STORE, noKeyText, refused } from "./replies";

const FIXED = "The model is fixed by the AI_MODEL setting of this server.";
const TEAM = "The person who connected the key for the team chooses the model.";

/**
 * The models the signed-in person can choose for the provider in `?provider=`, listed with their own key. Somebody who
 * writes with the team's key has nothing to choose.
 */
export async function handleModelList(
  deps: AiDeps,
  session: ResolvedSession,
  request: Request,
): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const provider = requestedProvider(query.get("provider") ?? undefined);
  if (!provider) return unknownProvider();
  const answer = (list: AiModelList) => jsonResponse(200, list, NO_STORE);
  const { name } = AI_PROVIDERS[provider];
  const fixed = fixedModel(deps, provider);
  if (fixed) return answer({ models: [fixed], typed: false, note: FIXED });
  const key = await usableKey(deps, session.member.id, provider);
  if (!key.ok)
    return answer({ models: null, typed: false, note: noKeyText(provider, key, mayConnectAi(session)) });
  if (key.team) return answer({ models: key.model ? [key.model] : null, typed: false, note: TEAM });
  const api = deps.providers[provider];
  if (!api.listModels) {
    const note = `${name} does not offer a list of its models. Type the id from its documentation.`;
    return answer({ models: null, typed: true, note });
  }
  try {
    return answer({ models: await api.listModels(key.key), typed: true, note: null });
  } catch (error) {
    if (!(error instanceof AiError)) throw error;
    return answer({
      models: null,
      typed: true,
      note: `The model list could not be loaded. ${error.message}`,
    });
  }
}

/** Uses a model, and with it its provider, for the signed-in person's suggestions from now on. */
export async function handleModelChoice(
  deps: AiDeps,
  session: ResolvedSession,
  request: Request,
): Promise<Response> {
  const body = await readJsonBody(request);
  const provider = requestedProvider(body.provider);
  if (!provider) return unknownProvider();
  const { model } = body;
  if (!isModelId(model))
    return refused(422, "model_malformed", "Enter a model id such as the ones the provider lists.");
  const fixed = fixedModel(deps, provider);
  if (fixed && model !== fixed) return refused(409, "model_fixed", FIXED);
  if (!(await chooseAi(deps, session.member.id, provider, fixed ? undefined : model)))
    return refused(409, "not_connected", NOT_YOURS);
  return ownKeysResponse(deps, session);
}
