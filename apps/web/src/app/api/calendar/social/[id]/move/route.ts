import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { moveSocialPost } from "@studio/networks/publishing/calendar";
import { authDeps } from "../../../../../../lib/auth";
import { guardRequest } from "../../../../../../lib/guard";
import { publishDeps } from "../../../../../../lib/publishing";
import { refusedWithoutZone, timeZone } from "../../../../../../lib/time-zone";

export const dynamic = "force-dynamic";

/**
 * Body: { day: "2027-12-24", time?: "17:00" }. Moves a scheduled or waiting social post to that day in the
 * workspace time zone, at the same time of day unless `time` is given. The queue's own checks apply (who may
 * schedule, not in the past, not while sending); a refusal changes nothing.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.draft");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  const noZone = await refusedWithoutZone();
  if (noZone) return noZone;
  const result = await moveSocialPost(await publishDeps(), guard.session, id, {
    day: typeof body.day === "string" ? body.day : "",
    time: typeof body.time === "string" ? body.time : null,
    zone: await timeZone(),
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { status: result.status, scheduledAt: result.scheduledAt.toISOString() });
}
