import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { authorize } from "@studio/core/rbac/authorize";
import { refusalResponse } from "@studio/core/rbac/guard";
import { startPost } from "@studio/github/blog/create";
import { blogActor, blogDeps } from "../../../lib/blog";
import { guardRequest } from "../../../lib/guard";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

/**
 * Opens an empty post for the editor. Body: { app, date? } (date: a day chosen on the calendar). Writing needs
 * blog.write for that app; an app outside the member's scope answers 404.
 */
export async function POST(request: Request): Promise<Response> {
  // The permission is checked before anything in the body is read, so a member who may not write learns nothing
  // from the answer; the app's scope is checked once the body names it.
  const guard = await guardRequest(request, "blog.write");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const app = typeof body.app === "string" && SLUG.test(body.app) ? body.app : null;
  if (!app) return jsonResponse(400, { error: "bad_request", message: "Choose an app for the post." });
  const scoped = authorize(guard.session, "blog.write", { app, mutation: true });
  if (!scoped.ok) return refusalResponse(scoped);
  const result = await startPost(await blogDeps(), guard.session, blogActor(guard.session, request), {
    app,
    date: typeof body.date === "string" ? body.date : undefined,
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(201, { id: result.id });
}
