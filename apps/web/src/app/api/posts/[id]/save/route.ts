import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { savePost, takeGithubVersion } from "@studio/github/blog/save";
import { GITHUB_MESSAGES } from "@studio/github/messages";
import { blogActor, postDeps } from "../../../../../lib/blog";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * Saves the post to GitHub as one commit. Body (all optional):
 * { overwrite: { theirsSha } } keeps the member's text over GitHub's version after a conflict;
 * { take: "github" } drops the member's draft and takes GitHub's version instead.
 * { minorEdit: true } leaves the updated date of a published post alone.
 * All are scoped to the member's apps inside the service (404 outside them).
 */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { id } = await params;
  const guard = await guardRequest(request, "blog.write");
  if (!guard.ok) return guard.response;
  const deps = await postDeps();
  if (!deps)
    return jsonResponse(503, { error: "github_not_configured", message: GITHUB_MESSAGES.notConfigured });
  const body = await readJsonBody(request);
  const actor = blogActor(guard.session, request);
  if (body.take === "github") {
    const taken = await takeGithubVersion(deps, guard.session, actor, id);
    if (!taken.ok) return jsonResponse(taken.status, { error: taken.code, message: taken.message });
    return jsonResponse(200, { taken: true });
  }
  const overwrite =
    body.overwrite && typeof body.overwrite === "object"
      ? {
          theirsSha:
            typeof (body.overwrite as { theirsSha?: unknown }).theirsSha === "string"
              ? (body.overwrite as { theirsSha: string }).theirsSha
              : null,
        }
      : undefined;
  const result = await savePost(deps, guard.session, actor, id, {
    overwrite,
    minorEdit: body.minorEdit === true,
  });
  if (result.ok) return jsonResponse(200, { commitSha: result.commitSha, unchanged: result.unchanged });
  return jsonResponse(result.status, {
    error: result.code,
    message: result.message,
    problems: result.problems,
    conflict: result.conflict,
  });
}
