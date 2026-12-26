import { jsonResponse } from "@studio/core/auth/http";
import { config } from "@studio/core/config";
import { CODE } from "@studio/core/tools/code";
import { CONNECTION_MESSAGES } from "@studio/core/tools/connections";
import { protectedResourceMetadata } from "@studio/core/tools/oauth/addresses";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ code: string }> };

/** Public (RFC 9728): which sign-in belongs to the address of a connection. The code is not looked up. */
export async function GET(_request: Request, { params }: Context): Promise<Response> {
  const { code } = await params;
  if (!CODE.test(code))
    return jsonResponse(404, { error: "not_found", message: CONNECTION_MESSAGES.notFound });
  return Response.json(protectedResourceMetadata(config().APP_URL, code), {
    headers: { "cache-control": "no-store" },
  });
}
