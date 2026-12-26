import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { convertIdeaToBlog, scheduleIdeaBlog } from "@studio/github/blog/idea-blog";
import { GITHUB_MESSAGES } from "@studio/github/messages";
import { workspaceSlots } from "@studio/networks/schedule/slots";
import { blogActor, blogDeps, postDeps } from "../../../../../lib/blog";
import { guardRequest } from "../../../../../lib/guard";
import { planMoment } from "../../../../../lib/plan-time";
import { ZONE_NOT_CHOSEN } from "@studio/core/workspace/time-zone";
import { workspaceZone } from "../../../../../lib/time-zone";

export const dynamic = "force-dynamic";

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * Turns the idea into a hidden blog post in its app. Returns { id }: open /posts/<id>. Needs "blog.write".
 * Body: {} uses the idea itself; { draft: { title, description, body } } uses a text the person reviewed. With
 * { schedule: true } a new post is also scheduled for the planned day or month, which needs "blog.publish" and passes
 * the same checks as scheduling it by hand; when that is refused the post stays hidden and `notScheduled` says why.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "blog.write");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const input = await readJsonBody(request);
  const actor = blogActor(guard.session, request);
  const draft =
    input.draft && typeof input.draft === "object" ? (input.draft as Record<string, unknown>) : null;
  const made = await convertIdeaToBlog(
    await blogDeps(),
    guard.session,
    actor,
    id,
    draft
      ? { title: text(draft.title), description: text(draft.description), body: text(draft.body) }
      : undefined,
  );
  if (!made.ok) return jsonResponse(made.status, { error: made.code, message: made.message });
  const saved = { id: made.id, existing: made.existing };
  if (input.schedule !== true || made.existing) return jsonResponse(200, saved);
  if (!(await workspaceZone()).chosen)
    return jsonResponse(200, { ...saved, notScheduled: ZONE_NOT_CHOSEN.message });
  const deps = await postDeps();
  if (!deps) return jsonResponse(200, { ...saved, notScheduled: GITHUB_MESSAGES.notConfigured });
  const result = await scheduleIdeaBlog(deps, guard.session, actor, id, await workspaceSlots(deps));
  return jsonResponse(
    200,
    result.ok
      ? { ...saved, scheduled: await planMoment(result.at) }
      : { ...saved, notScheduled: result.message },
  );
}
