import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { retryFailedComments, retryFailedDeliveries } from "@studio/networks/publishing/posts";
import { authDeps } from "../../../../../../lib/auth";
import { guardRequest } from "../../../../../../lib/guard";
import { publishDeps } from "../../../../../../lib/publishing";

export const dynamic = "force-dynamic";

/**
 * Body: { accountId?, comment? }. Sends again to the account(s) that failed and only to them; accounts that published are
 * not touched. With `comment: true` it sends only the first comment that failed, never the post. Needs "social.schedule"; a post of other apps answers 404.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.schedule");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  const retry = body.comment === true ? retryFailedComments : retryFailedDeliveries;
  const result = await retry(await publishDeps(), guard.session, id, {
    accountId: typeof body.accountId === "string" ? body.accountId : null,
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { retried: result.retried });
}
