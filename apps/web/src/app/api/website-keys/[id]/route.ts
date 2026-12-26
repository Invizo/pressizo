import { jsonResponse } from "@studio/core/auth/http";
import { endWebsiteKey } from "@studio/core/website/keys";
import { guardRequest } from "../../../../lib/guard";
import { toolActor } from "../../../../lib/tools";
import { keyDeps } from "../../../../lib/website-keys";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Ends a key for good. Owner only: needs "workspace.setup". */
export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const result = await endWebsiteKey(keyDeps(), toolActor(guard.session, request), (await params).id);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { ok: true });
}
