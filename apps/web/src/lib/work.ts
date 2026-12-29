import type { TaskFields, TaskChange, TaskOptions } from "@studio/core/work/tasks";
import { readJsonUpTo } from "@studio/core/rbac/roles-http";
import { fail, WORK_MESSAGES } from "@studio/core/work/messages";
import { docAnswer, docOptions, textOf, textOrNull } from "./docs";
import { today } from "./time-zone";

export type WorkContext = { params: Promise<{ id: string }> };

/** The answer of a service for projects and tasks as a response. */
export const workAnswer = docAnswer;
export const workOptions = docOptions;
export const taskOptions = async (request: Request): Promise<TaskOptions> => ({
  ...workOptions(request),
  today: await today(),
});

type Body = Record<string, unknown>;
/** The body of a request that holds texts. One that is too long is refused, and never read as an empty one. */
export async function workBody(
  request: Request,
  most = 200_000,
): Promise<{ ok: true; body: Body } | { ok: false; response: Response }> {
  const body = await readJsonUpTo(request, most);
  return body
    ? { ok: true, body }
    : { ok: false, response: workAnswer(fail(413, "too_long", WORK_MESSAGES.tooLong)) };
}

const texts = (value: unknown) =>
  Array.isArray(value) && value.every((v): v is string => typeof v === "string") ? value : undefined;
const isBody = (value: unknown): value is Body => typeof value === "object" && value !== null;

/**
 * The fields of a task in a body. What has the wrong kind is left out; whether a day, a person or a state exists is for
 * the service to say.
 */
export function fieldsIn(body: unknown): TaskChange["fields"] {
  if (!isBody(body)) return {};
  return {
    name: textOf(body.name),
    note: textOf(body.note),
    stateId: textOf(body.stateId),
    personId: textOrNull(body.personId),
    startsOn: textOrNull(body.startsOn),
    dueOn: textOrNull(body.dueOn),
    priority: textOrNull(body.priority) as TaskFields["priority"] | undefined,
    plannedMinutes:
      body.plannedMinutes === null || typeof body.plannedMinutes === "number"
        ? body.plannedMinutes
        : undefined,
    waitsFor: textOrNull(body.waitsFor),
    repeat:
      body.repeat === null
        ? null
        : isBody(body.repeat)
          ? (body.repeat as NonNullable<TaskFields["repeat"]>)
          : undefined,
    mediaIds: texts(body.mediaIds),
    done: typeof body.done === "boolean" ? body.done : undefined,
  };
}

export { texts as textsOf };
