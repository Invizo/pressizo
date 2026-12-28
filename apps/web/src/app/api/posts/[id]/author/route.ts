import { jsonResponse } from "@studio/core/auth/http";
import { setAuthor } from "@studio/core/blog/author";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { blogActor } from "../../../../../lib/blog";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Needs "blog.publish"; the post must be inside the member's apps (404 otherwise, checked by the service). */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { id } = await params;
  const guard = await guardRequest(request, "blog.publish");
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const memberId = typeof body.memberId === "string" ? body.memberId : "";
  const result = await setAuthor(db(), guard.session, blogActor(guard.session, request), id, memberId);
  if (result.ok) return jsonResponse(200, { author: result.author });
  return jsonResponse(result.status, { error: result.code, message: result.message });
}
