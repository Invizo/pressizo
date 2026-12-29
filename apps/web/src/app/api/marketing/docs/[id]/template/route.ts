import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { keepAsTemplate } from "@studio/core/docs/templates";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { docAnswer, docOptions, textOf, type DocContext } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Keeps the doc as a template for the team. Body: { title, share? }. One with the same name is replaced. */
export async function POST(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const { id } = await context.params;
  const title = textOf(body.title) ?? "";
  return docAnswer(
    await keepAsTemplate(db(), guard.session, id, title, body.share === true, docOptions(request)),
  );
}
