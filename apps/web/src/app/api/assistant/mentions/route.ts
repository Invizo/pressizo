import { handleMentions } from "@studio/api/assistant/http";
import { assistantDeps, assistantRequest } from "../../../../lib/assistant";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Posts the member can point at in a message. Only those they can see. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "ai.use");
  if (!guard.ok) return guard.response;
  return handleMentions(await assistantDeps(), assistantRequest(guard.session, request), request);
}
