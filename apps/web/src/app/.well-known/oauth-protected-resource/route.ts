import { config } from "@studio/core/config";
import { protectedResourceMetadata } from "@studio/core/tools/oauth/addresses";

export const dynamic = "force-dynamic";

/** Public (RFC 9728): tells a tool which sign-in belongs to /mcp. Holds this Studio's address and nothing else. */
export function GET(): Response {
  return Response.json(protectedResourceMetadata(config().APP_URL), {
    headers: { "cache-control": "no-store" },
  });
}
