import { handleCover } from "@studio/core/ai/cover";
import { aiDeps } from "../../../../lib/ai";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** One cover picture for a post, with the person's own key or the team's. Called only from the Make picture button; stores nothing. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "ai.use");
  if (!guard.ok) return guard.response;
  return handleCover(aiDeps(), guard.session, request);
}
