import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { publishNow } from "@studio/networks/publishing/queue";
import { authDeps } from "../../../../../../lib/auth";
import { guardRequest } from "../../../../../../lib/guard";
import { publishDeps } from "../../../../../../lib/publishing";

export const dynamic = "force-dynamic";

/** Makes a queued or missed post due now. Needs "social.schedule". */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.schedule");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const result = await publishNow(await publishDeps(), guard.session, id, {
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { status: "queued" });
}
