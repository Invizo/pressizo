import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { isNetworkId } from "@studio/networks/accounts/config";
import { startConnect } from "@studio/networks/accounts/connect";
import { browserSession } from "../../../../lib/accounts";
import { accountDepsWithSetup } from "../../../../lib/network-setup";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Body: { network }. Answers { url }: where to send the browser for the network's own sign-in and consent screen. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "social.accounts");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  if (!isNetworkId(body.network))
    return jsonResponse(422, { error: "unknown_network", message: "Choose one of the listed networks." });
  const result = await startConnect(
    await accountDepsWithSetup(),
    body.network,
    browserSession(guard.session),
  );
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { url: result.url });
}
