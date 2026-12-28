import { handleDecision } from "@studio/api/assistant/http";
import { assistantDeps, assistantRequest } from "../../../../lib/assistant";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** The member applies or discards changes. Each change also asks for the permission of what it does. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "ai.use");
  if (!guard.ok) return guard.response;
  return handleDecision(await assistantDeps(), assistantRequest(guard.session, request), request);
}
