import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { DOC_MESSAGES, fail } from "@studio/core/docs/messages";
import { deleteTemplate, templateBody } from "@studio/core/docs/templates";
import { docAnswer, docOptions, type DocContext } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const template = await templateBody(db(), (await context.params).id);
  return docAnswer(
    template ? { ok: true, ...template } : fail(404, "template_gone", DOC_MESSAGES.templateGone),
  );
}

/** Docs made from it stay as they are. */
export async function DELETE(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  return docAnswer(await deleteTemplate(db(), guard.session, (await context.params).id, docOptions(request)));
}
