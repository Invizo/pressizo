import type { AiProviderId } from "@studio/core/ai/catalogue";
import {
  AiError,
  type AgentCall,
  type AgentPicture,
  type AgentPiece,
  type AiProvider,
} from "@studio/core/ai/provider";
import {
  addMessages,
  addStep,
  changeView,
  stillBusy,
  type ChangeRow,
  type NewChange,
} from "@studio/core/assistant/store";
import {
  ASSISTANT_LIMITS,
  type AnswerLine,
  type StoredMessage,
  type StoredResult,
} from "@studio/core/assistant/types";
import { mayRun, type ToolCaller } from "@studio/core/tools/guard";
import type { Operation, StudioDeps } from "../operation";
import { failure, runOperation, type CallError } from "../run";
import { aboutChange } from "./about";
import { picturesOf } from "./files";
import { assistantInstruction, messagesFor } from "./instructions";
import { meant, MORE_TOOLS, shownTools, TITLES, toolsOf } from "./more";

/**
 * One answer of the assistant: the model is asked, what it wants to read is read, and it is asked again, until it has
 * said what it wants to say or wants to change something. A change never runs here. It is written down for the member,
 * and only their decision (decide.ts) runs it.
 */

export type Turn = {
  studio: StudioDeps;
  caller: ToolCaller;
  operations: readonly Operation[];
  chatId: string;
  provider: { id: AiProviderId; api: AiProvider; model: string; key: string };
  messages: StoredMessage[];
  changes: ChangeRow[];
  signal: AbortSignal;
  line: (line: AnswerLine) => void;
};

type ReadResult = Extract<StoredResult, { text: string }>;

const CUT =
  "\n[The answer was longer and ends here. Ask for less, and do not write over a text you have not seen whole.]";

const errorText = (error: CallError) =>
  JSON.stringify({
    error: {
      code: error.code,
      message: error.message,
      ...(error.problems ? { problems: error.problems } : {}),
    },
  });

/** An answer of the Studio as the model gets it. */
export function resultText(data: unknown): string {
  const text = JSON.stringify(data);
  return text.length <= ASSISTANT_LIMITS.resultChars
    ? text
    : `${text.slice(0, ASSISTANT_LIMITS.resultChars)}${CUT}`;
}

const invalid = (issues: { path: PropertyKey[]; message: string }[]): CallError =>
  failure(400, "invalid_input", "Some of the input is missing or wrong.", {
    problems: issues.map((i) => ({ field: i.path.join(".") || "input", message: i.message })),
  }).error;

/** Reads at once, or gives back the change the member has to decide about. */
async function handleCall(
  turn: Turn,
  made: AgentCall,
  place: number,
): Promise<ReadResult | { change: NewChange }> {
  const call = meant(made);
  const fail = (error: CallError): ReadResult => ({
    id: call.id,
    name: call.name,
    text: errorText(error),
    failed: true,
  });
  const { studio, caller } = turn;
  if (place >= ASSISTANT_LIMITS.calls)
    return fail(failure(400, "too_many", `At most ${ASSISTANT_LIMITS.calls} calls at a time.`).error);
  if (call.name === MORE_TOOLS) {
    const shown = shownTools(turn.operations, call.input);
    if (!shown) return fail(failure(404, "not_found", "There is no such area for this person.").error);
    turn.line({ step: TITLES[MORE_TOOLS]! });
    return { id: call.id, name: call.name, text: resultText(shown), failed: false };
  }
  const operation = turn.operations.find((o) => o.name === call.name);
  if (!operation) return fail(failure(404, "not_found", "There is no such tool for this person.").error);
  let input: unknown;
  try {
    input = JSON.parse(call.input || "{}");
  } catch {
    return fail(failure(400, "invalid_input", "The input is not complete JSON. Send the call again.").error);
  }
  if (operation.scope === "read") {
    turn.line({ step: operation.title });
    const result = await runOperation(studio, caller, operation, input);
    return result.ok
      ? { id: call.id, name: call.name, text: resultText(result.data), failed: false }
      : fail(result.error);
  }
  const refusal = mayRun(caller, operation);
  if (refusal) return fail(failure(refusal.status, refusal.code, refusal.message).error);
  const parsed = operation.input.safeParse(input);
  if (!parsed.success) return fail(invalid(parsed.error.issues));
  const about = await aboutChange(studio, caller, operation, parsed.data);
  if (!about.ok) return fail(about.error);
  return { change: { callId: call.id, name: call.name, input, about: about.about } };
}

/**
 * Runs until the assistant has answered, the member has to decide, or it breaks off. Throws what broke it, after the
 * text written so far is stored.
 */
export async function answer(turn: Turn): Promise<{ next: "write" | "decide" | "go_on"; steps: number }> {
  const { studio, chatId, provider } = turn;
  let textLast = false;
  const line = (next: AnswerLine) => {
    textLast = "text" in next;
    turn.line(next);
  };
  const { db, now } = studio;
  const tools = toolsOf(turn.operations);
  const instruction = assistantInstruction(studio.timeZone);
  const messages = [...turn.messages];
  let pictures = await picturesOf(studio, turn.caller, messages);

  /** The Studio does not know which models can see. One that refuses pictures is asked again without them. */
  async function* ask(): AsyncGenerator<AgentPiece> {
    const converse = (seen: ReadonlyMap<string, AgentPicture>) =>
      provider.api.converse({
        credential: provider.key,
        model: provider.model,
        instruction,
        messages: messagesFor(messages, turn.changes, {
          provider: provider.id,
          model: provider.model,
          timeZone: studio.timeZone,
          pictures: seen,
        }),
        tools,
        signal: turn.signal,
      });
    let some = false;
    try {
      for await (const piece of converse(pictures)) {
        some = true;
        yield piece;
      }
    } catch (error) {
      const refused = error instanceof AiError && ["rejected", "model_unavailable"].includes(error.kind);
      if (some || pictures.size === 0 || !refused) throw error;
      pictures = new Map();
      yield* converse(pictures);
    }
  }

  for (let step = 1; step <= ASSISTANT_LIMITS.steps; step++) {
    let written = "";
    let whole: Extract<StoredMessage, { role: "assistant" }> | null = null;
    const by = { provider: provider.id, model: provider.model };
    try {
      for await (const piece of ask()) {
        if ("text" in piece) {
          // A step without anything to show stands between two texts, which would run into each other.
          line({ text: `${!written && textLast ? "\n\n" : ""}${piece.text}` });
          written += piece.text;
        } else whole = { role: "assistant", ...piece.answer, ...by };
      }
      if (!whole) throw new Error("the provider's answer had no end");
      if (whole.calls.length === 0) {
        await addMessages(db, chatId, [whole], now());
        return { next: "write", steps: step };
      }
      const results: (ReadResult | { change: NewChange })[] = [];
      for (const [place, call] of whole.calls.entries()) {
        turn.signal.throwIfAborted();
        results.push(await handleCall({ ...turn, line }, call, place));
      }
      turn.signal.throwIfAborted();
      const made = await addStep(db, chatId, whole, results, now());
      if (made.length > 0) {
        line({ changes: made.map(changeView) });
        return { next: "decide", steps: step };
      }
      messages.push(whole, { role: "results", results: results as ReadResult[] });
      await stillBusy(db, chatId, now());
    } catch (error) {
      // What the person has read stays in the chat. Calls without their results would make it useless for the model.
      if (written.trim())
        await addMessages(
          db,
          chatId,
          [{ role: "assistant", text: written, calls: [], ...by, stopped: true }],
          now(),
        );
      throw error;
    }
  }
  return { next: "go_on", steps: ASSISTANT_LIMITS.steps };
}
