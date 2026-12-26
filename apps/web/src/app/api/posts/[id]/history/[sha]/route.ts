import { jsonResponse } from "@studio/core/auth/http";
import { GITHUB_MESSAGES } from "@studio/github/messages";
import { readVersion } from "@studio/github/blog/history";
import { postDeps } from "../../../../../../lib/blog";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; sha: string }> };

/** One older version's text and the current text, for the comparison. Needs "view posts". */
export async function GET(request: Request, { params }: Context): Promise<Response> {
  const { id, sha } = await params;
  const guard = await guardRequest(request, "blog.view");
  if (!guard.ok) return guard.response;
  const deps = await postDeps();
  if (!deps)
    return jsonResponse(503, { error: "github_not_configured", message: GITHUB_MESSAGES.notConfigured });
  const result = await readVersion(deps, guard.session, id, sha);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { text: result.text, currentText: result.currentText, sha: result.sha });
}
