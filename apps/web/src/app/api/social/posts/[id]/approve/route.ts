import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { fromLocalInput } from "@studio/core/blog/time";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { approveSocialPost } from "@studio/networks/publishing/approval";
import { PUBLISH_MESSAGES } from "@studio/networks/publishing/messages";
import { authDeps } from "../../../../../../lib/auth";
import { guardRequest } from "../../../../../../lib/guard";
import { publishDeps } from "../../../../../../lib/publishing";
import { refusedWithoutZone, timeZone } from "../../../../../../lib/time-zone";

export const dynamic = "force-dynamic";

/**
 * Body: { at?: "2027-01-11T09:00" }. Approves a waiting post into the queue. `at` (workspace wall clock time) is
 * required when the post's time has passed or was never set. Needs "social.approve".
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.approve");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  const noZone = body.at ? await refusedWithoutZone() : null;
  if (noZone) return noZone;
  let at: Date | null = null;
  if (typeof body.at === "string" && body.at !== "") {
    at = fromLocalInput(body.at, await timeZone());
    if (!at) return jsonResponse(400, { error: "bad_time", message: PUBLISH_MESSAGES.badTime });
  }
  const result = await approveSocialPost(await publishDeps(), guard.session, id, {
    at,
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { status: result.status, scheduledAt: result.scheduledAt.toISOString() });
}
