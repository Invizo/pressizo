import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { GITHUB_MESSAGES } from "@studio/github/messages";
import { restoreVersion } from "@studio/github/blog/history";
import { blogActor, postDeps } from "../../../../../lib/blog";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Body { sha }. Restores that version as a new commit. Needs "write posts" (the service also asks for "make visible" when the visibility would change). */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { id } = await params;
  const guard = await guardRequest(request, "blog.write");
  if (!guard.ok) return guard.response;
  const deps = await postDeps();
  if (!deps)
    return jsonResponse(503, { error: "github_not_configured", message: GITHUB_MESSAGES.notConfigured });
  const body = await readJsonBody(request);
  const result = await restoreVersion(
    deps,
    guard.session,
    blogActor(guard.session, request),
    id,
    typeof body.sha === "string" ? body.sha : "",
  );
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { message: result.message, unchanged: result.unchanged });
}
