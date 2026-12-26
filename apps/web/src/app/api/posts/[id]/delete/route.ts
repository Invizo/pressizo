import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { GITHUB_MESSAGES } from "@studio/github/messages";
import { deletePost } from "@studio/github/blog/history";
import { blogActor, postDeps } from "../../../../../lib/blog";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Body { confirm }: the word DELETE, typed by the member. Needs "delete posts"; the delete is a commit. */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { id } = await params;
  const guard = await guardRequest(request, "blog.delete");
  if (!guard.ok) return guard.response;
  const deps = await postDeps();
  if (!deps)
    return jsonResponse(503, { error: "github_not_configured", message: GITHUB_MESSAGES.notConfigured });
  const body = await readJsonBody(request);
  const result = await deletePost(
    deps,
    guard.session,
    blogActor(guard.session, request),
    id,
    typeof body.confirm === "string" ? body.confirm : "",
  );
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { message: result.message });
}
