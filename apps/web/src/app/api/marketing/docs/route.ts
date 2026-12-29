import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { createDoc, listDocs, searchDocs } from "@studio/core/docs/docs";
import { createTable } from "@studio/core/docs/table/tables";
import { copyDoc, createFromTemplate } from "@studio/core/docs/templates";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { docAnswer, docOptions, textOf, textOrNull } from "../../../../lib/docs";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Every doc the member may open, in the order of the tree. With ?q= those with these words, the best first. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const words = new URL(request.url).searchParams.get("q");
  if (words !== null) return jsonResponse(200, { found: await searchDocs(db(), guard.session, words) });
  return jsonResponse(200, { docs: await listDocs(db(), guard.session) });
}

/**
 * Body: { title?, parentId?, privateToMe?, template? }, with { table: true } for a table and { inText: true } when it
 * stands in the text of its parent, or { copyOf } for a second doc with the same text. Returns { id }: open /docs/<id>.
 */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const input = {
    title: textOf(body.title),
    parentId: textOrNull(body.parentId),
    privateToMe: body.privateToMe === true,
  };
  const template = textOf(body.template);
  const copyOf = textOf(body.copyOf);
  const options = docOptions(request);
  if (copyOf) return docAnswer(await copyDoc(db(), guard.session, copyOf, options));
  if (body.table === true)
    return docAnswer(
      await createTable(db(), guard.session, { ...input, inText: body.inText === true }, options),
    );
  return docAnswer(
    template
      ? await createFromTemplate(db(), guard.session, template, input, options)
      : await createDoc(db(), guard.session, input, options),
  );
}
