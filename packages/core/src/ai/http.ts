import { jsonResponse } from "../auth/http";
import type { ResolvedSession } from "../auth/sessions";
import { readJsonBody } from "../rbac/roles-http";
import { requestedProvider } from "./catalogue";
import { chooseAi, connectAi, disconnectAi, ownKeys, shareAi, type Actor, type AiDeps } from "./connection";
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

/** Somebody chooses for a key that is not theirs, or that they never had. */
export const NOT_YOURS =
  "You have no key of your own for this provider. What the team writes with is chosen by the person who connected it.";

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
  const result = await connectAi(
    deps,
    actorOf(session, ip),
    requestedProvider(body.provider),
    body.key,
    typeof body.shared === "boolean" ? body.shared : undefined,
  );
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
  if (!(await chooseAi(deps, session.member.id, provider))) return refused(409, "not_connected", NOT_YOURS);
  return ownKeysResponse(deps, session);
}

/** Body: { provider, shared }. Whether the team writes with this key of the signed-in member. */
export async function handleShare(
  deps: AiDeps,
  session: ResolvedSession,
  request: Request,
  ip: string | null,
): Promise<Response> {
  const body = await readJsonBody(request);
  const provider = requestedProvider(body.provider);
  if (!provider) return unknownProvider();
  if (typeof body.shared !== "boolean")
    return refused(422, "invalid", "Say whether the key is shared with the team.");
  if (!(await shareAi(deps, actorOf(session, ip), provider, body.shared)))
    return refused(409, "not_connected", NOT_YOURS);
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
