import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { GITHUB_MESSAGES } from "@studio/github/messages";
import { moveScheduledPost } from "@studio/github/blog/calendar-move";
import { blogActor, postDeps } from "../../../../../../lib/blog";
import { guardRequest } from "../../../../../../lib/guard";
import { refusedWithoutZone } from "../../../../../../lib/time-zone";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * Body: { day: "2027-12-24", time?: "09:00" }. Moves a scheduled blog post to that day (same time of day unless
 * `time` is given). Needs "make visible" (blog.publish); a post outside the member's apps answers 404.
 */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { id } = await params;
  const guard = await guardRequest(request, "blog.publish");
  if (!guard.ok) return guard.response;
  const noZone = await refusedWithoutZone();
  if (noZone) return noZone;
  const deps = await postDeps();
  if (!deps)
    return jsonResponse(503, { error: "github_not_configured", message: GITHUB_MESSAGES.notConfigured });
  const body = await readJsonBody(request);
  const result = await moveScheduledPost(deps, guard.session, blogActor(guard.session, request), id, {
    day: typeof body.day === "string" ? body.day : "",
    time: typeof body.time === "string" ? body.time : null,
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { message: result.message });
}
