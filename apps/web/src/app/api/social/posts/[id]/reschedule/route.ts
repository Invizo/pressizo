import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { fromLocalInput } from "@studio/core/blog/time";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { PUBLISH_MESSAGES } from "@studio/networks/publishing/messages";
import { rescheduleSocialPost } from "@studio/networks/publishing/queue";
import { authDeps } from "../../../../../../lib/auth";
import { guardRequest } from "../../../../../../lib/guard";
import { publishDeps } from "../../../../../../lib/publishing";
import { refusedWithoutZone, timeZone } from "../../../../../../lib/time-zone";

export const dynamic = "force-dynamic";

/** Body: { at: "2027-01-11T09:00" } or { slot: "next" }. Moves a waiting, queued or missed post. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.draft");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  const zone = await timeZone();
  const noZone = await refusedWithoutZone();
  if (noZone) return noZone;
  let at: Date | null = null;
  if (typeof body.at === "string" && body.at !== "") {
    at = fromLocalInput(body.at, zone);
    if (!at) return jsonResponse(400, { error: "bad_time", message: PUBLISH_MESSAGES.badTime });
  }
  const result = await rescheduleSocialPost(await publishDeps(), guard.session, id, {
    at,
    slot: body.slot === "next" ? "next" : undefined,
    zone,
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { status: result.status, scheduledAt: result.scheduledAt.toISOString() });
}
