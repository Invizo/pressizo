import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { docNotFound } from "@studio/core/docs/messages";
import { keepOwnText, listVersions } from "@studio/core/docs/versions";
import { docAnswer, docOptions, readDocBody, type DocContext } from "../../../../../../lib/docs";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const versions = await listVersions(db(), guard.session, (await context.params).id);
  return versions ? jsonResponse(200, { versions }) : docAnswer(docNotFound());
}

/** Keeps a text that could not be joined with that of the team. Body: { body }. */
export async function POST(request: Request, context: DocContext): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const { body } = await readDocBody(request);
  return docAnswer(
    await keepOwnText(db(), guard.session, (await context.params).id, body, docOptions(request)),
  );
}
