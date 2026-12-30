import { handleMessage } from "@studio/api/assistant/http";
import { assistantDeps, assistantRequest } from "../../../../lib/assistant";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** One message to the assistant, answered in pieces with the member's own key or the team's. It changes nothing by itself. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "ai.use");
  if (!guard.ok) return guard.response;
  return handleMessage(await assistantDeps(), assistantRequest(guard.session, request), request);
}
