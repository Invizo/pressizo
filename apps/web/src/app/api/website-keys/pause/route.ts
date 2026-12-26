import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { pauseWebsiteAccess } from "@studio/core/website/keys";
import { guardRequest } from "../../../../lib/guard";
import { toolActor } from "../../../../lib/tools";

export const dynamic = "force-dynamic";

/** Body: { paused: boolean }. Stops or lets through all websites, pictures included. Owner only. */
export async function PUT(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { paused } = await readJsonBody(request);
  if (typeof paused !== "boolean")
    return jsonResponse(400, { error: "invalid_input", message: "Say whether to pause or to resume." });
  await pauseWebsiteAccess(db(), toolActor(guard.session, request), paused);
  return jsonResponse(200, { paused });
}
