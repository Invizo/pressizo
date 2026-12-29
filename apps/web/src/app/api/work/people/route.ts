import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { TASK_PERMISSION } from "@studio/core/work/access";
import { projectNotFound } from "@studio/core/work/messages";
import { taskPeople } from "@studio/core/work/people";
import { getProject } from "@studio/core/work/projects";
import { guardRequest } from "../../../../lib/guard";
import { workAnswer } from "../../../../lib/work";

export const dynamic = "force-dynamic";

/** Who can be given a task of the project `?project=`. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  const id = new URL(request.url).searchParams.get("project") ?? "";
  const project = await getProject(db(), guard.session, id);
  if (!project) return workAnswer(projectNotFound());
  return jsonResponse(200, { people: await taskPeople(db(), project.app?.slug ?? null) });
}
