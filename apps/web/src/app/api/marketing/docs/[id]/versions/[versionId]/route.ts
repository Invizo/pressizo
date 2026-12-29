import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { DOC_MESSAGES, fail } from "@studio/core/docs/messages";
import { docNames } from "@studio/core/docs/names";
import { refsIn } from "@studio/core/docs/schema";
import { valuesThen } from "@studio/core/docs/table/rows";
import { readVersion, restoreVersion } from "@studio/core/docs/versions";
import { docAnswer, docOptions } from "../../../../../../../lib/docs";
import { guardRequest } from "../../../../../../../lib/guard";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; versionId: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const { id, versionId } = await context.params;
  const version = await readVersion(db(), guard.session, id, versionId);
  if (!version) return docAnswer(fail(404, "version_gone", DOC_MESSAGES.versionGone));
  const [names, row] = await Promise.all([
    docNames(db(), guard.session, refsIn(version.body)),
    valuesThen(db(), guard.session, version),
  ]);
  return jsonResponse(200, { version, names, row });
}

/** Brings this version back. The text from before becomes a version. */
export async function POST(request: Request, context: Context): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  const { id, versionId } = await context.params;
  return docAnswer(await restoreVersion(db(), guard.session, id, versionId, docOptions(request)));
}
