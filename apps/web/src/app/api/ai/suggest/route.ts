import { handleSuggest } from "@studio/core/ai/suggest";
import { aiDeps } from "../../../../lib/ai";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** One suggestion for text the person chose to send, with their own key or the team's. Called only from the Send button. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "ai.use");
  if (!guard.ok) return guard.response;
  return handleSuggest(aiDeps(), guard.session, request);
}
