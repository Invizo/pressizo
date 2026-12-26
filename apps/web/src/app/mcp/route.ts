import { refusalAnswer } from "@studio/api/answers";
import { foreignOrigin, handleMcp } from "@studio/api/mcp";
import { config } from "@studio/core/config";
import { guardTool, studioDeps } from "../../lib/tools";

export const dynamic = "force-dynamic";

/** The MCP endpoint (Streamable HTTP, POST only). Every request stands for itself; the Studio keeps no session. */
export async function POST(request: Request): Promise<Response> {
  const { APP_URL } = config();
  const foreign = foreignOrigin(request, APP_URL);
  if (foreign) return foreign;
  const guard = await guardTool(request, "mcp");
  if (!guard.ok) return refusalAnswer(guard.refusal, APP_URL, request.headers.has("authorization"));
  return handleMcp(await studioDeps(), guard.caller, request);
}
