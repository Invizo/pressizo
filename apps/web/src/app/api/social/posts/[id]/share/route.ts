import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { endShare, sharePost } from "@studio/networks/publishing/share";
import { authDeps } from "../../../../../../lib/auth";
import { guardRequest } from "../../../../../../lib/guard";
import { publishDeps, shareDeps } from "../../../../../../lib/publishing";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * Body: { days: 7 | 30 | 90 }. Makes the page that shows the post to someone without an account, and answers with its
 * address, which is not shown again. Needs "social.draft"; posts of other apps answer 404.
 */
export async function POST(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, "social.draft");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const { appUrl, trustProxy } = authDeps();
  const result = await sharePost(await shareDeps(), guard.session, (await context.params).id, {
    days: Number(body.days),
    ip: clientIp(request.headers, trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(201, {
    url: new URL(`/show/${result.token}`, appUrl).toString(),
    openUntil: result.expiresAt.toISOString(),
  });
}

/** Ends the open page of the post at once. Needs "social.draft". */
export async function DELETE(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, "social.draft");
  if (!guard.ok) return guard.response;
  const result = await endShare(await publishDeps(), guard.session, (await context.params).id, {
    ip: clientIp(request.headers, authDeps().trustProxy),
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { ended: true });
}
