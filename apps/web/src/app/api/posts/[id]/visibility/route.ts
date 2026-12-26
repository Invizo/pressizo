import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { GITHUB_MESSAGES } from "@studio/github/messages";
import { cancelSchedule, makeHidden, makeVisible, schedulePost } from "@studio/github/blog/visibility";
import { blogActor, postDeps } from "../../../../../lib/blog";
import { guardRequest } from "../../../../../lib/guard";
import { refusedWithoutZone } from "../../../../../lib/time-zone";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * Body { action: "visible" | "hidden" | "schedule" | "cancel_schedule", at?: "2027-12-21T09:00", read?: string }.
 * Every action needs "make visible" (blog.publish); the post must be inside the member's apps (404 otherwise,
 * checked by the service). `at` is wall clock time in the workspace time zone. `read` is the post's updatedAt on the
 * page that asks: "visible" and "schedule" are refused when the post has changed since.
 */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { id } = await params;
  const guard = await guardRequest(request, "blog.publish");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const noZone = body.action === "schedule" ? await refusedWithoutZone() : null;
  if (noZone) return noZone;
  const deps = await postDeps();
  if (!deps)
    return jsonResponse(503, { error: "github_not_configured", message: GITHUB_MESSAGES.notConfigured });
  const actor = blogActor(guard.session, request);
  const session = guard.session;
  const read = typeof body.read === "string" ? body.read : undefined;
  const result =
    body.action === "visible"
      ? await makeVisible(deps, session, actor, id, read)
      : body.action === "hidden"
        ? await makeHidden(deps, session, actor, id)
        : body.action === "cancel_schedule"
          ? await cancelSchedule(deps, session, actor, id)
          : body.action === "schedule"
            ? await schedulePost(deps, session, actor, id, typeof body.at === "string" ? body.at : "", read)
            : null;
  if (!result)
    return jsonResponse(400, { error: "bad_request", message: "Choose what to do with the post." });
  if (result.ok) return jsonResponse(200, { message: result.message });
  return jsonResponse(result.status, {
    error: result.code,
    message: result.message,
    problems: "problems" in result ? result.problems : undefined,
  });
}
