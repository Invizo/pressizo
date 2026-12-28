import { handleChats } from "@studio/api/assistant/http";
import { assistantDeps, assistantRequest } from "../../../../lib/assistant";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** The member's own chats, the last one first. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "ai.use");
  if (!guard.ok) return guard.response;
  return handleChats(await assistantDeps(), assistantRequest(guard.session, request), request);
}
