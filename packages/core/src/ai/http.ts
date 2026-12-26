import { jsonResponse } from "../auth/http";
import type { ResolvedSession } from "../auth/sessions";
import { readJsonBody } from "../rbac/roles-http";
import { requestedProvider } from "./catalogue";
import { chooseAi, connectAi, disconnectAi, ownKeys, type Actor, type AiDeps } from "./connection";
import { NO_STORE, refused } from "./replies";

/**
 * Handlers for the connection routes. The routes call the guard first (route-manifest.test.ts), then these.
 * Every answer names the connected providers, with the model and when the key was checked, never a key. The member is always
 * the signed-in one.
 */

export const actorOf = (session: ResolvedSession, ip: string | null): Actor => ({
  memberId: session.member.id,
  email: session.member.email,
  name: session.member.name,
  ip,
});

export async function ownKeysResponse(deps: AiDeps, session: ResolvedSession): Promise<Response> {
  const own = await ownKeys(deps, session.member.id);
  const connected = own.connected.map((c) => ({ ...c, checkedAt: c.checkedAt.toISOString() }));
  return jsonResponse(200, { inUse: own.inUse, connected }, NO_STORE);
}

export const unknownProvider = () => refused(422, "provider_unknown", "Choose one of the listed providers.");

export const handleConnectionStatus = ownKeysResponse;

export async function handleConnect(
  deps: AiDeps,
  session: ResolvedSession,
  request: Request,
  ip: string | null,
): Promise<Response> {
  const body = await readJsonBody(request);
  const result = await connectAi(deps, actorOf(session, ip), requestedProvider(body.provider), body.key);
  if (!result.ok) return refused(result.status, result.code, result.message);
  return ownKeysResponse(deps, session);
}

export async function handleChoose(
  deps: AiDeps,
  session: ResolvedSession,
  request: Request,
): Promise<Response> {
  const provider = requestedProvider((await readJsonBody(request)).provider);
  if (!provider) return unknownProvider();
  if (!(await chooseAi(deps, session.member.id, provider)))
    return refused(409, "not_connected", "Connect your own key for this provider first.");
  return ownKeysResponse(deps, session);
}

export async function handleRemove(
  deps: AiDeps,
  session: ResolvedSession,
  request: Request,
  ip: string | null,
): Promise<Response> {
  const provider = requestedProvider((await readJsonBody(request)).provider);
  if (!provider) return unknownProvider();
  await disconnectAi(deps, actorOf(session, ip), provider);
  return ownKeysResponse(deps, session);
}
