import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { saveSocialPost } from "@studio/networks/publishing/posts";
import { authDeps } from "../../../../lib/auth";
import { guardRequest } from "../../../../lib/guard";
import { publishDeps } from "../../../../lib/publishing";
import { postInputFrom } from "../../../../lib/social-body";

export const dynamic = "force-dynamic";

/**
 * Body: { id?, mainText, link, mediaIds, variants, accountIds }. Creates a draft or updates one. Needs
 * "social.draft"; accounts and files outside the member's apps answer 404.
 */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "social.draft");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const result = await saveSocialPost(await publishDeps(), guard.session, postInputFrom(body), {
    id: typeof body.id === "string" ? body.id : null,
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { id: result.id, problems: result.check.problems });
}
