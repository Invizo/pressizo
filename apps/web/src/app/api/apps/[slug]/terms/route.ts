import { addTerm } from "@studio/core/apps/terms";
import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { appActor } from "../../../../../lib/app-actor";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Adds a category or a tag to an app. Body: { kind: "category" | "tag", name: string }. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await params;
  const guard = await guardRequest(request, "blog.categories", { app: slug });
  if (!guard.ok) return guard.response;
  const { kind, name } = await readJsonBody(request);
  const result = await addTerm(db(), appActor(guard.session, request), slug, { kind, name });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(201, { term: result.term });
}
