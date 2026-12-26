import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { isNetworkId } from "@studio/networks/accounts/config";
import { clearSetup, getSetupStatus, saveSetup, SETUP_MESSAGES } from "@studio/networks/setup";
import { guardRequest } from "../../../../../lib/guard";
import { setupActor, setupDeps } from "../../../../../lib/network-setup";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ network: string }> };

const unknown = () => jsonResponse(404, { error: "unknown_network", message: SETUP_MESSAGES.unknown });

/** Whether the network is set up and where from. Never the secret. Owner only ("Set up connections"). */
export async function GET(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { network } = await context.params;
  if (!isNetworkId(network)) return unknown();
  return jsonResponse(200, { setup: await getSetupStatus(setupDeps(), network) });
}

/** Body: { clientId, clientSecret, access? }. Saves them encrypted. Answers the new status, never the values. */
export async function PUT(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { network } = await context.params;
  if (!isNetworkId(network)) return unknown();
  const body = await readJsonBody(request);
  const result = await saveSetup(setupDeps(), setupActor(guard.session, request), network, {
    clientId: body.clientId,
    clientSecret: body.clientSecret,
    access: body.access,
  });
  if (!result.ok)
    return jsonResponse(result.status, { error: result.code, message: result.message, field: result.field });
  return jsonResponse(200, { setup: result.status, message: result.message });
}

/** Removes the saved values. Connected accounts stay listed and show "Reconnect needed" once their token needs refreshing. */
export async function DELETE(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { network } = await context.params;
  if (!isNetworkId(network)) return unknown();
  const result = await clearSetup(setupDeps(), setupActor(guard.session, request), network);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { setup: result.status, message: result.message });
}
