import { handleModelChoice, handleModelList } from "@studio/core/ai/model-http";
import { aiDeps } from "../../../../lib/ai";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** The models the signed-in member's own key can use, for the model menu in the editors. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "ai.use");
  if (!guard.ok) return guard.response;
  return handleModelList(aiDeps(), guard.session, request);
}

/** Keeps the model the signed-in member chose, for their own suggestions only. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "ai.use");
  if (!guard.ok) return guard.response;
  return handleModelChoice(aiDeps(), guard.session, request);
}
