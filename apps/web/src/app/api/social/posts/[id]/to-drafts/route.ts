import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { toDrafts } from "@studio/networks/publishing/queue";
import { authDeps } from "../../../../../../lib/auth";
import { guardRequest } from "../../../../../../lib/guard";
import { publishDeps } from "../../../../../../lib/publishing";

export const dynamic = "force-dynamic";

/** Moves a waiting, queued or missed post back to drafts so it can be edited. Needs "social.draft". */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.draft");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const result = await toDrafts(await publishDeps(), guard.session, id, {
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { status: "draft" });
}
