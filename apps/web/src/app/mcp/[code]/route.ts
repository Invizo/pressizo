import { refusalAnswer } from "@studio/api/answers";
import { foreignOrigin, handleMcp } from "@studio/api/mcp";
import { jsonResponse } from "@studio/core/auth/http";
import { config } from "@studio/core/config";
import { CODE } from "@studio/core/tools/code";
import { CONNECTION_MESSAGES } from "@studio/core/tools/connections";
import { guardTool, studioDeps } from "../../../lib/tools";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ code: string }> };

/**
 * The MCP endpoint of one connection. The code says which one, it opens nothing: only access that its member allowed
 * for this address passes the guard. A code that does not exist gets the same 401 as one that does.
 */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { APP_URL } = config();
  const foreign = foreignOrigin(request, APP_URL);
  if (foreign) return foreign;
  const { code } = await params;
  if (!CODE.test(code))
    return jsonResponse(404, { error: "not_found", message: CONNECTION_MESSAGES.notFound });
  const guard = await guardTool(request, "mcp", code);
  if (!guard.ok) return refusalAnswer(guard.refusal, APP_URL, request.headers.has("authorization"), code);
  return handleMcp(await studioDeps(), guard.caller, request);
}
