import { handleChat, handleDelete, handleRename } from "@studio/api/assistant/http";
import { assistantDeps, assistantRequest } from "../../../../../lib/assistant";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** One chat of the member. Somebody else's chat is not found. */
export async function GET(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "ai.use");
  if (!guard.ok) return guard.response;
  return handleChat(await assistantDeps(), assistantRequest(guard.session, request), (await params).id);
}

export async function PATCH(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "ai.use");
  if (!guard.ok) return guard.response;
  const own = assistantRequest(guard.session, request);
  return handleRename(await assistantDeps(), own, request, (await params).id);
}

export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "ai.use");
  if (!guard.ok) return guard.response;
  return handleDelete(await assistantDeps(), assistantRequest(guard.session, request), (await params).id);
}
