import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { sendBackSocialPost } from "@studio/networks/publishing/approval";
import { authDeps } from "../../../../../../lib/auth";
import { guardRequest } from "../../../../../../lib/guard";
import { publishDeps } from "../../../../../../lib/publishing";

export const dynamic = "force-dynamic";

/** Body: { note }. Returns a waiting post to drafts with the note. Needs "social.approve". */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.approve");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  const result = await sendBackSocialPost(await publishDeps(), guard.session, id, {
    note: typeof body.note === "string" ? body.note : "",
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { status: "draft" });
}
