import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { PUBLISH_MESSAGES as M } from "@studio/networks/publishing/messages";
import { saveSocialPost } from "@studio/networks/publishing/posts";
import { authDeps } from "../../../../lib/auth";
import { guardRequest } from "../../../../lib/guard";
import { publishDeps } from "../../../../lib/publishing";
import { postInputFrom } from "../../../../lib/social-body";

export const dynamic = "force-dynamic";

/** Room for every text of a post: its versions and its threads. */
const MAX_BODY = 1_000_000;

/**
 * Body: { id?, revision?, mainText, link, mediaIds, variants, accountIds }. Creates a draft or updates one. Needs
 * "social.draft"; accounts and files outside the member's apps answer 404. With the `revision` the page read, a draft
 * that was changed elsewhere since is left alone and the answer is 409 `conflict`.
 */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "social.draft");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request, MAX_BODY);
  // A body that could not be read must not empty the stored draft.
  if (typeof body.mainText !== "string") return jsonResponse(400, { error: "bad_body", message: M.badBody });
  const result = await saveSocialPost(await publishDeps(), guard.session, postInputFrom(body), {
    id: typeof body.id === "string" ? body.id : null,
    ...(typeof body.revision === "string" ? { revision: body.revision } : {}),
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { id: result.id, revision: result.revision, problems: result.check.problems });
}
