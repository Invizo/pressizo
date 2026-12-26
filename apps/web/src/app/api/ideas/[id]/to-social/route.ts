import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { convertIdeaToSocial, scheduleIdeaSocial } from "@studio/networks/publishing/idea-social";
import { authDeps } from "../../../../../lib/auth";
import { guardRequest } from "../../../../../lib/guard";
import { planMoment } from "../../../../../lib/plan-time";
import { publishDeps } from "../../../../../lib/publishing";
import { timeZone, workspaceZone } from "../../../../../lib/time-zone";
import { ZONE_NOT_CHOSEN } from "@studio/core/workspace/time-zone";

export const dynamic = "force-dynamic";

/**
 * Turns the idea into a draft social post. Returns { id }: open /compose?post=<id>. Needs "social.draft".
 * Body: {} uses the idea's own text; { draft: { text, accountIds } } uses a text the person reviewed. With
 * { schedule: true } a new post also gets the first free posting time of the planned day or month. A member without
 * "social.schedule" sends it for approval instead (`waiting`), as in the composer; when it can't be scheduled it
 * stays a draft and `notScheduled` says why.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.draft");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const input = await readJsonBody(request);
  const draft =
    input.draft && typeof input.draft === "object" ? (input.draft as Record<string, unknown>) : null;
  const deps = await publishDeps();
  const ip = clientIp(request.headers, authDeps().trustProxy);
  const made = await convertIdeaToSocial(deps, guard.session, id, {
    ip,
    ...(draft
      ? {
          draft: {
            text: typeof draft.text === "string" ? draft.text : "",
            accountIds: Array.isArray(draft.accountIds)
              ? draft.accountIds.filter((x): x is string => typeof x === "string")
              : [],
          },
        }
      : {}),
  });
  if (!made.ok) return jsonResponse(made.status, { error: made.code, message: made.message });
  const saved = { id: made.id, existing: made.existing };
  if (input.schedule !== true || made.existing) return jsonResponse(200, saved);
  if (!(await workspaceZone()).chosen)
    return jsonResponse(200, { ...saved, notScheduled: ZONE_NOT_CHOSEN.message });
  const result = await scheduleIdeaSocial(deps, guard.session, id, await timeZone(), { ip });
  if (!result.ok) {
    const problems = result.problems?.map((p) => p.message).join(" ");
    return jsonResponse(200, { ...saved, notScheduled: problems || result.message });
  }
  return jsonResponse(200, {
    ...saved,
    scheduled: await planMoment(result.at),
    waiting: result.status === "waiting_approval",
  });
}
