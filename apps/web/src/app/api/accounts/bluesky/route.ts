import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { connectBluesky } from "@studio/networks/accounts/connect";
import { accountDeps, browserSession } from "../../../../lib/accounts";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Body: { handle, appPassword }. The app password is checked with Bluesky, sealed and never echoed back. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "social.accounts");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const result = await connectBluesky(await accountDeps(), browserSession(guard.session), {
    handle: text(body.handle),
    appPassword: text(body.appPassword),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { pending: result.id });
}
