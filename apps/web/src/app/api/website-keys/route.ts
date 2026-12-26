import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { createWebsiteKey, listWebsiteKeys, websiteAccessPaused } from "@studio/core/website/keys";
import { guardRequest } from "../../../lib/guard";
import { toolActor } from "../../../lib/tools";
import { keyDeps } from "../../../lib/website-keys";

export const dynamic = "force-dynamic";

/** The keys that nobody has ended, with their use. Owner only: needs "workspace.setup". */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const deps = keyDeps();
  const [keys, paused] = await Promise.all([listWebsiteKeys(deps), websiteAccessPaused(deps.db)]);
  return jsonResponse(200, { keys, paused });
}

/** Body: { name, app, perMinute: 60 | 120 | 600, days }. Makes a key and answers with it once. Owner only. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { name, app, perMinute, days } = await readJsonBody(request);
  const result = await createWebsiteKey(keyDeps(), toolActor(guard.session, request), {
    name,
    app,
    perMinute,
    days,
  });
  if (!result.ok)
    return jsonResponse(result.status, { error: result.code, message: result.message, field: result.field });
  return jsonResponse(201, { id: result.id, name: result.name, key: result.key });
}
