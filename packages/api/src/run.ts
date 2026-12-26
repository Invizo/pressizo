import { currentRequestId } from "@studio/core/logging/context";
import { logger } from "@studio/core/logging/logger";
import { admitCall, type ToolCaller } from "@studio/core/tools/guard";
import { finishCall, forgetCall, REPEAT_KEY, startCall } from "@studio/core/tools/repeat";
import type { ToolScope } from "@studio/core/tools/scopes";
import { OperationError, type Operation, type Problem, type StudioDeps } from "./operation";

/** The one way an operation runs, whether it was called over MCP or over the REST API. */

export type CallError = {
  code: string;
  message: string;
  requestId: string | null;
  /** The fields or accounts concerned, when there are any. */
  problems?: Problem[];
};
export type CallResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; error: CallError; scope?: ToolScope; retryAfterSeconds?: number };

export const CALL_MESSAGES = {
  invalid: "Some of the input is missing or wrong.",
  repeatKey: "A repeat key has 8 to 100 characters: letters, digits, dot, colon, dash and underscore.",
  otherInput: "This repeat key was already used for a different call. Use a new key.",
  running:
    "The first call with this repeat key has not finished. Wait a moment, then check whether it was done before you try again.",
  failed: "The Studio could not do this because of an unexpected error. Try again, or do it in the Studio.",
} as const;

export function failure(
  status: number,
  code: string,
  message: string,
  more: { problems?: Problem[]; scope?: ToolScope; retryAfterSeconds?: number } = {},
): Extract<CallResult, { ok: false }> {
  return {
    ok: false,
    status,
    error: {
      code,
      message,
      requestId: currentRequestId(),
      ...(more.problems?.length ? { problems: more.problems } : {}),
    },
    ...(more.scope ? { scope: more.scope } : {}),
    ...(more.retryAfterSeconds ? { retryAfterSeconds: more.retryAfterSeconds } : {}),
  };
}

export async function runOperation(
  studio: StudioDeps,
  caller: ToolCaller,
  operation: Operation,
  rawInput: unknown,
  repeatKey: string | null = null,
  /** Set when the caller has done `admitCall` for this operation already, so the call is not counted twice. */
  admitted = false,
): Promise<CallResult> {
  // The permission comes before the input, so a tool that may not do this learns nothing from the answer.
  const refusal = admitted ? null : await admitCall(studio.auth, caller, operation);
  if (refusal) return failure(refusal.status, refusal.code, refusal.message, refusal);
  const parsed = operation.input.safeParse(rawInput ?? {});
  if (!parsed.success)
    return failure(400, "invalid_input", CALL_MESSAGES.invalid, {
      problems: parsed.error.issues.map((issue) => ({
        field: issue.path.join(".") || (issue.code === "unrecognized_keys" ? issue.keys.join(", ") : "input"),
        message: issue.message,
      })),
    });
  const changes = operation.scope !== "read";
  const call = changes && repeatKey ? { credentialId: caller.credential.id, key: repeatKey } : null;
  if (call) {
    if (!REPEAT_KEY.test(call.key)) return failure(400, "invalid_input", CALL_MESSAGES.repeatKey);
    const started = await startCall(studio.db, call, operation.name, parsed.data);
    if (started.state === "done") return { ok: true, data: started.answer as Record<string, unknown> };
    if (started.state === "other_input") return failure(409, "repeat_key_reused", CALL_MESSAGES.otherInput);
    if (started.state === "running") return failure(409, "in_progress", CALL_MESSAGES.running);
  }
  const { member } = caller.session;
  try {
    const answer = await operation.run(
      {
        caller,
        session: caller.session,
        actor: { memberId: member.id, email: member.email, name: member.name, ip: caller.ip },
        studio,
      },
      parsed.data,
    );
    const data = operation.output.parse(answer) as Record<string, unknown>;
    if (call) await finishCall(studio.db, call, data);
    return { ok: true, data };
  } catch (error) {
    if (error instanceof OperationError) {
      if (call) await forgetCall(studio.db, call);
      return failure(error.status, error.code, error.message, {
        ...(error.problems ? { problems: error.problems } : {}),
        ...(error.scope ? { scope: error.scope } : {}),
      });
    }
    // Something broke halfway: the repeat key stays "running", because nobody knows how far it came.
    logger().error({ event: "tool.failed", operation: operation.name, err: error }, "tool call failed");
    return failure(500, "unexpected", CALL_MESSAGES.failed);
  }
}
