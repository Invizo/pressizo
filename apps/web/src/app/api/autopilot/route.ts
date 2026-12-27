import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { saveAutopilotRule, switchAutopilotOff } from "@studio/networks/autopilot/rules";
import { accountDeps } from "../../../lib/accounts";
import { aiDeps, requestIp } from "../../../lib/ai";
import { guardRequest } from "../../../lib/guard";

export const dynamic = "force-dynamic";

/** The app the settings belong to; null stands for ideas without an app and has to be said, not left out. */
const appOf = (body: Record<string, unknown>): string | null | undefined =>
  body.appSlug === null ? null : typeof body.appSlug === "string" ? body.appSlug : undefined;
const appMissing = () =>
  jsonResponse(400, {
    error: "app_needed",
    message: "Say which app this is for, or null for ideas without one.",
  });

/**
 * Body: { appSlug, allIdeas, accountIds, skillId?, provider, leadDays, direct }. Saves how Autopilot works for the app
 * and switches it on, with the AI key of the member who saves. `direct` also needs "social.schedule".
 */
export async function PUT(request: Request): Promise<Response> {
  const guard = await guardRequest(request, ["social.draft"]);
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const appSlug = appOf(body);
  if (appSlug === undefined) return appMissing();
  const result = await saveAutopilotRule(
    { accounts: await accountDeps(), ai: aiDeps() },
    guard.session,
    {
      appSlug,
      allIdeas: body.allIdeas === true,
      accountIds: Array.isArray(body.accountIds)
        ? body.accountIds.filter((x): x is string => typeof x === "string")
        : [],
      skillId: typeof body.skillId === "string" ? body.skillId : null,
      provider: typeof body.provider === "string" ? body.provider : "",
      leadDays: typeof body.leadDays === "number" ? body.leadDays : Number.NaN,
      direct: body.direct === true,
    },
    { ip: requestIp(request) },
  );
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { ok: true });
}

/** Body: { appSlug }. Switches Autopilot off for the app; its settings and the posts it wrote stay. */
export async function DELETE(request: Request): Promise<Response> {
  const guard = await guardRequest(request, ["social.draft"]);
  if (!guard.ok) return guard.response;
  const appSlug = appOf(await readJsonBody(request));
  if (appSlug === undefined) return appMissing();
  const result = await switchAutopilotOff(db(), guard.session, appSlug, { ip: requestIp(request) });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { ok: true });
}
