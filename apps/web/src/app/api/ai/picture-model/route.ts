import { handlePictureModel, handlePictureModelChange } from "@studio/core/ai/picture-model-http";
import { aiDeps, requestIp } from "../../../../lib/ai";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Owner only (workspace.setup is locked to Owner): which model makes the covers, and the models to choose from. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  return handlePictureModel(aiDeps(), guard.session, request);
}

export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  return handlePictureModelChange(aiDeps(), guard.session, request, requestIp(request));
}
