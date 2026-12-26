import { jsonResponse } from "@studio/core/auth/http";
import { GITHUB_MESSAGES } from "@studio/github/messages";
import { restoreDeleted } from "@studio/github/blog/history";
import { blogActor, postDeps } from "../../../../../lib/blog";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Brings a deleted post back (its last version is committed again). Needs "delete posts". */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { id } = await params;
  const guard = await guardRequest(request, "blog.delete");
  if (!guard.ok) return guard.response;
  const deps = await postDeps();
  if (!deps)
    return jsonResponse(503, { error: "github_not_configured", message: GITHUB_MESSAGES.notConfigured });
  const result = await restoreDeleted(deps, guard.session, blogActor(guard.session, request), id);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { message: result.message });
}
