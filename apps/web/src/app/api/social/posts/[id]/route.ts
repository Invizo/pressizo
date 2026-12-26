import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { PUBLISH_MESSAGES } from "@studio/networks/publishing/messages";
import { deleteSocialDraft, loadVisiblePost } from "@studio/networks/publishing/posts";
import { statusView } from "@studio/networks/publishing/view";
import { authDeps } from "../../../../../lib/auth";
import { guardRequest } from "../../../../../lib/guard";
import { publishDeps } from "../../../../../lib/publishing";

export const dynamic = "force-dynamic";

/** The post's status and each account's record, for the status panel to poll. Needs "social.draft"; posts of other apps answer 404. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const guard = await guardRequest(request, "social.draft");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const detail = await loadVisiblePost(await publishDeps(), guard.session, id);
  if (!detail) return jsonResponse(404, { error: "not_found", message: PUBLISH_MESSAGES.notFound });
  return jsonResponse(200, statusView(detail));
}

/** Deletes a draft. Needs "social.draft"; a post that is queued or sent answers 409, one of other apps 404. */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.draft");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const result = await deleteSocialDraft(await publishDeps(), guard.session, id, {
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { deleted: true });
}
