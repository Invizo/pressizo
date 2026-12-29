import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { addComment, listComments } from "@studio/core/docs/comments";
import { docNotFound } from "@studio/core/docs/messages";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { docAnswer, docOptions, textOf, type DocContext } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const comments = await listComments(db(), guard.session, (await context.params).id);
  return comments ? jsonResponse(200, { comments }) : docAnswer(docNotFound());
}

/** Body: { text, blockId? } for a comment, { text, parentId } for an answer. Also works on a locked doc. */
export async function POST(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request, 20_000);
  const input = {
    text: textOf(body.text) ?? "",
    blockId: textOf(body.blockId),
    parentId: textOf(body.parentId),
  };
  return docAnswer(
    await addComment(db(), guard.session, (await context.params).id, input, docOptions(request)),
  );
}
