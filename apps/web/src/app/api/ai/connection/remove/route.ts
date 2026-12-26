import { handleRemove } from "@studio/core/ai/http";
import { requireSessionMutation } from "@studio/core/auth/http";
import { authDeps } from "../../../../../lib/auth";
import { aiDeps, requestIp } from "../../../../../lib/ai";

export const dynamic = "force-dynamic";

/** Removes the caller's own stored key for one provider. Needs a session and CSRF token but no permission, so a person whose role lost AI writing help can still delete their key. */
export async function POST(request: Request): Promise<Response> {
  const checked = await requireSessionMutation(authDeps(), request);
  if ("response" in checked) return checked.response;
  return handleRemove(aiDeps(), checked.resolved, request, requestIp(request));
}
