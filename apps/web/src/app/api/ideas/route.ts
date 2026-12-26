import { clientIp, jsonResponse } from "@studio/core/auth/http";
import { asPlanKind, PLAN_PERMISSIONS } from "@studio/core/plan/access";
import { createIdea } from "@studio/core/plan/ideas";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { authDeps } from "../../../lib/auth";
import { guardRequest } from "../../../lib/guard";
import { timeZone } from "../../../lib/time-zone";

export const dynamic = "force-dynamic";

/**
 * Body: { text, kind?, appSlug?, topics?, plannedFor?, skillId? }. Saves an idea, for a month ("2027-03"), a day
 * ("2027-03-14") or no date yet. Needs "social.draft", or "blog.write" for an idea that is (also) for the blog.
 */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, PLAN_PERMISSIONS);
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const result = await createIdea(
    db(),
    guard.session,
    {
      text: typeof body.text === "string" ? body.text : "",
      kind: asPlanKind(body.kind),
      appSlug: typeof body.appSlug === "string" && body.appSlug !== "" ? body.appSlug : null,
      topics: Array.isArray(body.topics) ? body.topics.filter((x): x is string => typeof x === "string") : [],
      plannedFor: typeof body.plannedFor === "string" ? body.plannedFor : null,
      skillId: typeof body.skillId === "string" ? body.skillId : null,
    },
    { ip: clientIp(request.headers, authDeps().trustProxy), timeZone: await timeZone() },
  );
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(201, { id: result.id });
}
