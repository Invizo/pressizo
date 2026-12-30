import { handleShare } from "@studio/core/ai/http";
import { aiDeps, requestIp } from "../../../../../lib/ai";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Lets the team write with the signed-in member's own key for a provider, or takes that back. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "ai.connect");
  if (!guard.ok) return guard.response;
  return handleShare(aiDeps(), guard.session, request, requestIp(request));
}
