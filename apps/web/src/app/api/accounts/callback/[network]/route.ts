import { config } from "@studio/core/config";
import { callbackHop, isNetworkId } from "@studio/networks/accounts/config";
import { handleCallback } from "@studio/networks/accounts/connect";
import { accountActor, browserSession } from "../../../../../lib/accounts";
import { accountDepsWithSetup } from "../../../../../lib/network-setup";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/**
 * Where each network sends the browser back (the redirect URL registered in its developer app).
 * Not public: it needs the signed-in session that started the connection, and the one-time state must match that session.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ network: string }> },
): Promise<Response> {
  const { network } = await context.params;
  const query = new URL(request.url).searchParams;
  // X comes back at 127.0.0.1 when the Studio runs at localhost. No session lives there, so only the address changes.
  const hop = isNetworkId(network)
    ? callbackHop(config().APP_URL, network, request.headers.get("host"), query)
    : null;
  if (hop) return Response.redirect(hop, 303);
  const guard = await guardRequest(request, "social.accounts");
  if (!guard.ok) return guard.response;
  const deps = await accountDepsWithSetup();
  const target = new URL("/accounts", deps.appUrl);
  if (!isNetworkId(network)) {
    target.searchParams.set("connect", "invalid");
    return Response.redirect(target.toString(), 303);
  }
  const result = await handleCallback(deps, network, query, {
    ...accountActor(guard.session, request),
    ...browserSession(guard.session),
  });
  if (result.kind === "pending") target.searchParams.set("pending", result.id);
  else if (result.kind === "error") {
    target.searchParams.set("connect", "error");
    target.searchParams.set("detail", result.message.slice(0, 300));
  } else target.searchParams.set("connect", result.kind);
  return Response.redirect(target.toString(), 303);
}
