import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { PROJECT_PERMISSION, TASK_PERMISSION } from "@studio/core/work/access";
import { createProject, listProjects } from "@studio/core/work/projects";
import { isStateSet } from "@studio/core/work/states";
import { guardRequest } from "../../../../lib/guard";
import { textOf, textOrNull } from "../../../../lib/docs";
import { today } from "../../../../lib/time-zone";
import { textsOf, workAnswer, workOptions } from "../../../../lib/work";

export const dynamic = "force-dynamic";

/** The projects of the member's apps, with how far each one is. `?archived=1`: those that were put away. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  const archived = new URL(request.url).searchParams.get("archived") === "1";
  const projects = await listProjects(db(), guard.session, await today(), { archived });
  return jsonResponse(200, { projects });
}

/** Body: { name, appSlug?, states? }. States are the name of a set, or a list of names. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, PROJECT_PERMISSION);
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const input = {
    name: textOf(body.name) ?? "",
    appSlug: textOrNull(body.appSlug),
    states: isStateSet(body.states) ? body.states : textsOf(body.states),
  };
  return workAnswer(await createProject(db(), guard.session, input, workOptions(request)));
}
