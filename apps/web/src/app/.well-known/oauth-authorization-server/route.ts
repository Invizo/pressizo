import { config } from "@studio/core/config";
import { authorizationServerMetadata } from "@studio/core/tools/oauth/addresses";

export const dynamic = "force-dynamic";

/** Public (RFC 8414): the addresses of the sign-in for tools and what it supports. */
export function GET(): Response {
  return Response.json(authorizationServerMetadata(config().APP_URL), {
    headers: { "cache-control": "no-store" },
  });
}
