import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { PROJECT_PERMISSION } from "@studio/core/work/access";
import { archiveProject } from "@studio/core/work/projects";
import { guardRequest } from "../../../../../../lib/guard";
import { workAnswer, workOptions, type WorkContext } from "../../../../../../lib/work";

export const dynamic = "force-dynamic";

/** Body: { archived }. false brings the project back with everything in it. */
export async function POST(request: Request, context: WorkContext): Promise<Response> {
  const guard = await guardRequest(request, PROJECT_PERMISSION);
  if (!guard.ok) return guard.response;
  const { archived } = await readJsonBody(request);
  const { id } = await context.params;
  return workAnswer(await archiveProject(db(), guard.session, id, archived !== false, workOptions(request)));
}
