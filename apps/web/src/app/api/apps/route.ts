import { addApp } from "@studio/core/apps/add";
import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { githubActor } from "../../../lib/github";
import { guardRequest } from "../../../lib/guard";

export const dynamic = "force-dynamic";

/** Body { name }: adds an app while posts are kept in the Studio. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.apps");
  if (!guard.ok) return guard.response;
  // Someone limited to some apps could not open the one they add.
  if (guard.session.member.appScope !== null)
    return jsonResponse(403, {
      error: "forbidden",
      message: "You work on some apps only, so you cannot add another one. Ask an Owner.",
    });
  const result = await addApp(db(), githubActor(guard.session, request), (await readJsonBody(request)).name);
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { slug: result.slug, name: result.name });
}
