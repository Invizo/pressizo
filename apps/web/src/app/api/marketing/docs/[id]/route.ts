import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { openCommentCount } from "@studio/core/docs/comments";
import { deleteDoc, getDoc, keepForMe, pinDoc } from "@studio/core/docs/docs";
import { docNotFound } from "@studio/core/docs/messages";
import { docNames } from "@studio/core/docs/names";
import { refsIn } from "@studio/core/docs/schema";
import { renameDocOrRow } from "@studio/core/docs/table/rows";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { docAnswer, docOptions, textOf, type DocContext } from "../../../../../lib/docs";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** The doc, and the names of what it mentions. */
export async function GET(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const doc = await getDoc(db(), guard.session, (await context.params).id);
  if (!doc) return docAnswer(docNotFound());
  const [names, comments] = await Promise.all([
    docNames(db(), guard.session, refsIn(doc.body)),
    openCommentCount(db(), guard.session, doc.id),
  ]);
  return jsonResponse(200, { doc, names, comments });
}

/** Body: one of { title }, { pinned } or { privateToMe }. */
export async function PATCH(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  const title = textOf(body.title);
  if (title !== undefined)
    return docAnswer(await renameDocOrRow(db(), guard.session, id, title, docOptions(request)));
  if (typeof body.pinned === "boolean") return docAnswer(await pinDoc(db(), guard.session, id, body.pinned));
  if (typeof body.privateToMe === "boolean")
    return docAnswer(await keepForMe(db(), guard.session, id, body.privateToMe, docOptions(request)));
  return jsonResponse(400, { error: "bad_request", message: "Nothing to change was sent." });
}

/** With everything inside. It can be brought back for 30 days. */
export async function DELETE(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  return docAnswer(await deleteDoc(db(), guard.session, (await context.params).id, docOptions(request)));
}
