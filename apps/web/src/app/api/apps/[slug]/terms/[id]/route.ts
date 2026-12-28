import { removeTerm, renameTerm, type TermResult } from "@studio/core/apps/terms";
import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { appActor } from "../../../../../../lib/app-actor";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ slug: string; id: string }> };

const answer = (result: TermResult) =>
  result.ok
    ? jsonResponse(200, { term: result.term })
    : jsonResponse(result.status, { error: result.code, message: result.message });

/** Gives a category or a tag another name. Body: { name: string }. */
export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { slug, id } = await params;
  const guard = await guardRequest(request, "blog.categories", { app: slug });
  if (!guard.ok) return guard.response;
  const { name } = await readJsonBody(request);
  return answer(await renameTerm(db(), appActor(guard.session, request), slug, id, name));
}

/** Takes a category or a tag out of the list. */
export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  const { slug, id } = await params;
  const guard = await guardRequest(request, "blog.categories", { app: slug });
  if (!guard.ok) return guard.response;
  return answer(await removeTerm(db(), appActor(guard.session, request), slug, id));
}
