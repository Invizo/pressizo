import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { fromLocalInput } from "@studio/core/blog/time";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { scheduleSocialPost } from "@studio/networks/publishing/approval";
import { loadVisiblePost } from "@studio/networks/publishing/posts";
import { PUBLISH_MESSAGES } from "@studio/networks/publishing/messages";
import { nextFreeSlotFor } from "@studio/networks/schedule/slots";
import { authDeps } from "../../../../../../lib/auth";
import { guardRequest } from "../../../../../../lib/guard";
import { publishDeps } from "../../../../../../lib/publishing";
import { refusedWithoutZone, timeZone } from "../../../../../../lib/time-zone";

export const dynamic = "force-dynamic";

/**
 * Body: { at: "2027-01-11T09:00" | null } or { slot: "next" }. `at` is wall clock time in the workspace time zone;
 * null sends now; "next" takes the first posting time that is free on every chosen account.
 * Needs "social.draft". A member with "social.schedule" puts the post in the queue; anyone else sends it for
 * approval (status `waiting_approval`) and the approvers are told.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.draft");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  const noZone = body.at || body.slot ? await refusedWithoutZone() : null;
  if (noZone) return noZone;
  let at: Date | null = null;
  if (body.slot === "next") {
    const found = await loadVisiblePost(await publishDeps(), guard.session, id);
    if (!found) return jsonResponse(404, { error: "not_found", message: PUBLISH_MESSAGES.notFound });
    at = await nextFreeSlotFor(
      (await publishDeps()).accounts,
      found.deliveries.map((d) => d.accountId),
      await timeZone(),
      { exceptPostId: id },
    );
    if (!at) return jsonResponse(409, { error: "no_free_slot", message: PUBLISH_MESSAGES.noFreeSlot });
  } else if (typeof body.at === "string" && body.at !== "") {
    at = fromLocalInput(body.at, await timeZone());
    if (!at) return jsonResponse(400, { error: "bad_time", message: PUBLISH_MESSAGES.badTime });
  }
  const result = await scheduleSocialPost(await publishDeps(), guard.session, id, {
    at,
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok)
    return jsonResponse(result.status, {
      error: result.code,
      message: result.message,
      problems: result.problems,
    });
  return jsonResponse(200, { status: result.status, scheduledAt: result.scheduledAt?.toISOString() ?? null });
}
