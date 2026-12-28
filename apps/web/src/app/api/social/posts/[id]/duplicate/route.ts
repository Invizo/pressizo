import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { duplicateSocialPost } from "@studio/networks/publishing/posts";
import { authDeps } from "../../../../../../lib/auth";
import { guardRequest } from "../../../../../../lib/guard";
import { publishDeps } from "../../../../../../lib/publishing";

export const dynamic = "force-dynamic";

/** Makes a new draft from a post, sent ones too. Needs "social.draft"; posts of other apps answer 404. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.draft");
  if (!guard.ok) return guard.response;
  const result = await duplicateSocialPost(await publishDeps(), guard.session, (await context.params).id, {
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(201, { id: result.id, missing: result.missing });
}
