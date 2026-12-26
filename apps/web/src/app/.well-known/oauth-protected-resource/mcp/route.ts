import { config } from "@studio/core/config";
import { protectedResourceMetadata } from "@studio/core/tools/oauth/addresses";

export const dynamic = "force-dynamic";

/** Public (RFC 9728): the same document at the address made from the path /mcp, where clients look first. */
export function GET(): Response {
  return Response.json(protectedResourceMetadata(config().APP_URL), {
    headers: { "cache-control": "no-store" },
  });
}
