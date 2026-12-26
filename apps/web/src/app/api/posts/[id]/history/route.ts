import { jsonResponse } from "@studio/core/auth/http";
import { GITHUB_MESSAGES } from "@studio/github/messages";
import { loadHistory } from "@studio/github/blog/history";
import { postDeps } from "../../../../../lib/blog";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** The post file's Git history. Needs "view posts"; the post must be inside the member's apps (404 otherwise). */
export async function GET(request: Request, { params }: Context): Promise<Response> {
  const { id } = await params;
  const guard = await guardRequest(request, "blog.view");
  if (!guard.ok) return guard.response;
  const deps = await postDeps();
  if (!deps)
    return jsonResponse(503, { error: "github_not_configured", message: GITHUB_MESSAGES.notConfigured });
  const result = await loadHistory(deps, guard.session, id);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { revisions: result.revisions, stale: result.stale });
}
