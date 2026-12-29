import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { PROJECT_PERMISSION, TASK_PERMISSION } from "@studio/core/work/access";
import { projectTasks } from "@studio/core/work/list";
import { projectNotFound } from "@studio/core/work/messages";
import { getProject, updateProject } from "@studio/core/work/projects";
import { textOf, textOrNull, wholeNumber } from "../../../../../lib/docs";
import { guardRequest } from "../../../../../lib/guard";
import { workAnswer, workOptions, type WorkContext } from "../../../../../lib/work";

export const dynamic = "force-dynamic";

/** The project with its tasks. `?done=all`: every one that is done, and not only the last ones. */
export async function GET(request: Request, context: WorkContext): Promise<Response> {
  const guard = await guardRequest(request, TASK_PERMISSION);
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const project = await getProject(db(), guard.session, id);
  if (!project) return workAnswer(projectNotFound());
  const allDone = new URL(request.url).searchParams.get("done") === "all";
  return jsonResponse(200, { project, ...(await projectTasks(db(), guard.session, id, { allDone })) });
}

const stateIn = (value: unknown) => {
  const { id, name } = (value ?? {}) as Record<string, unknown>;
  return { id: textOrNull(id), name: textOf(name) ?? "" };
};

/** Body: { revision } and any of { name }, { appSlug } and { states: [{ id?, name }] }, all of them in order. */
export async function PATCH(request: Request, context: WorkContext): Promise<Response> {
  const guard = await guardRequest(request, PROJECT_PERMISSION);
  if (!guard.ok) return guard.response;
  const body = await readJsonBody(request);
  const change = {
    name: textOf(body.name),
    appSlug: textOrNull(body.appSlug),
    states: Array.isArray(body.states) ? body.states.map(stateIn) : undefined,
    revision: wholeNumber(body.revision) ?? -1,
  };
  return workAnswer(
    await updateProject(db(), guard.session, (await context.params).id, change, workOptions(request)),
  );
}
