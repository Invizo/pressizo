import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { pauseQueue, resumeQueue } from "@studio/networks/publishing/queue";
import { accountActor, accountDeps, accountScope } from "../../../../../lib/accounts";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Body: { paused: true | false }. Pauses or resumes one account's queue. Needs "social.accounts". */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.accounts");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  if (typeof body.paused !== "boolean")
    return jsonResponse(400, { error: "bad_request", message: "Say whether the queue is paused or not." });
  const args = [
    await accountDeps(),
    accountActor(guard.session, request),
    accountScope(guard.session),
    id,
  ] as const;
  const result = body.paused ? await pauseQueue(...args) : await resumeQueue(...args);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { paused: body.paused });
}
