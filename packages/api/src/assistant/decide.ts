import {
  changesOf,
  changeView,
  discardChanges,
  endBroken,
  findChat,
  finishChange,
  messagesOf,
  nextOf,
  takeChange,
  type ChangeRow,
} from "@studio/core/assistant/store";
import type { ChangeAbout, ChangeView, ChatView } from "@studio/core/assistant/types";
import { setVia } from "@studio/core/logging/context";
import { logger } from "@studio/core/logging/logger";
import type { ToolCaller } from "@studio/core/tools/guard";
import { EVERYTHING } from "../catalogue";
import type { StudioDeps } from "../operation";
import { failure, runOperation, type CallResult } from "../run";
import { linkIn } from "./about";
import { resultText } from "./turn";

export const DISCARDED = "The person did not want this change. Nothing was changed. Do not send it again.";
export const PASSED_OVER =
  "The person wrote something else instead of deciding, so this was not done. Nothing was changed.";

const messageIn = (data: Record<string, unknown>) =>
  typeof data.message === "string" ? data.message : "Done.";

/** Why it did not work, in one text: the message, then the fields or accounts concerned. */
const whyNot = ({ error }: Extract<CallResult, { ok: false }>) =>
  [error.message, ...(error.problems ?? []).map((p) => p.message)].join(" ");

/**
 * Runs one change the member has approved. It runs from the input that was stored with the card, never from anything
 * the browser sends, and with the permissions the member has now.
 */
async function run(studio: StudioDeps, caller: ToolCaller, change: ChangeRow): Promise<void> {
  const operation = EVERYTHING.find((o) => o.name === change.operation);
  let result: CallResult;
  try {
    result = operation
      ? await runOperation(studio, caller, operation, change.input)
      : failure(404, "not_found", "The Studio does not do this any more.");
  } catch (error) {
    logger().error({ event: "assistant.change_failed", operation: change.operation, err: error }, "change");
    result = failure(500, "unexpected", "The Studio could not do this because of an unexpected error.");
  }
  if (!result.ok) {
    await finishChange(studio.db, change.id, {
      status: "failed",
      result: JSON.stringify({ error: result.error }),
      message: whyNot(result),
    });
    return;
  }
  const about = change.about as ChangeAbout;
  await finishChange(studio.db, change.id, {
    status: "done",
    result: resultText(result.data),
    message: messageIn(result.data),
    about: { ...about, link: linkIn(result.data, studio.appUrl) ?? about.link },
  });
}

export type Decision = { chat: string; ids: string[]; decision: "apply" | "discard" };
export type Decided = { changes: ChangeView[]; next: ChatView["next"] };

/** The member's answer to changes of their own chat. Null when there is no such chat. */
export async function decide(
  studio: StudioDeps,
  caller: ToolCaller,
  { chat, ids, decision }: Decision,
): Promise<Decided | null> {
  const { db, now } = studio;
  const found = await findChat(db, caller.session.member.id, chat);
  if (!found) return null;
  await endBroken(db, chat, now());
  if (decision === "discard") await discardChanges(db, chat, DISCARDED, now(), ids);
  else {
    setVia(caller.via);
    // One after the other and in the order they were asked for: a later one may build on an earlier one.
    const wanted = (await changesOf(db, chat)).filter((c) => ids.includes(c.id));
    for (const { id } of wanted) {
      const change = await takeChange(db, chat, id, now());
      if (change) await run(studio, caller, change);
    }
  }
  const changes = await changesOf(db, chat);
  return {
    changes: changes.filter((c) => ids.includes(c.id)).map(changeView),
    next: nextOf(await messagesOf(db, chat), changes),
  };
}
