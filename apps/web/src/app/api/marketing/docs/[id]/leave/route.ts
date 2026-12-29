import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { leaveDoc } from "@studio/core/docs/steps";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { textOf, type DocContext } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** The page was closed. Body: { client }. */
export async function POST(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  await leaveDoc(db(), guard.session, (await context.params).id, textOf(body.client) ?? "");
  return jsonResponse(200, { ok: true });
}
