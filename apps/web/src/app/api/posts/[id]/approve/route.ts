import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { approvePost } from "@studio/github/blog/review";
import { GITHUB_MESSAGES } from "@studio/github/messages";
import { blogActor, postDeps } from "../../../../../lib/blog";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * Body { read?: string }, the post's updatedAt on the page that asks: refused when the post has changed since.
 * Needs "blog.publish"; the post must be inside the member's apps (404 otherwise, checked by the service).
 */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { id } = await params;
  const guard = await guardRequest(request, "blog.publish");
  if (!guard.ok) return guard.response;
  const deps = await postDeps();
  if (!deps)
    return jsonResponse(503, { error: "github_not_configured", message: GITHUB_MESSAGES.notConfigured });

  const body = await readJsonBody(request);
  const read = typeof body.read === "string" ? body.read : undefined;
  const result = await approvePost(deps, guard.session, blogActor(guard.session, request), id, read);
  if (result.ok) return jsonResponse(200, { emailed: result.emailed ?? null });
  return jsonResponse(result.status, {
    error: result.code,
    message: result.message,
    problems: "problems" in result ? result.problems : undefined,
  });
}
