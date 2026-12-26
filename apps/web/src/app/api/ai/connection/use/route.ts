import { handleChoose } from "@studio/core/ai/http";
import { aiDeps } from "../../../../../lib/ai";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Uses another provider the signed-in member has connected. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "ai.use");
  if (!guard.ok) return guard.response;
  return handleChoose(aiDeps(), guard.session, request);
}
