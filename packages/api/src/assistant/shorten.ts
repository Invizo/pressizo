import type { AgentMessage, AgentResult } from "@studio/core/ai/provider";
import { ASSISTANT_LIMITS } from "@studio/core/assistant/types";
import { meant } from "./more";

/**
 * Makes the older part of a long chat shorter for the model, so that a chat never has to end. Nothing changes in what
 * is stored or shown.
 */

export type Item = {
  message: AgentMessage;
  /** What the person wrote, as opposed to results that go in as words. */
  person?: true;
  /** The results behind such words, to shorten each of them. */
  results?: readonly AgentResult[];
};

/** Enough for the ID, the title and the state, with which the model can read the item again. */
const RESULT_HEAD = 400;
const TEXT_HEAD = 2_000;
const RESULT_CUT = "\n[The rest is left out, because this chat is long. Read it again before you use it.]";
const TEXT_CUT = "\n[The rest of this older message is left out, because this chat is long.]";
const TOO_MUCH = "\n[Too much at once: the rest is left out. Ask for this one again, by itself.]";
const BEGINNING = "[The beginning of this chat is left out, because it is long.]\n\n";

const cut = (text: string, head: number, note: string) =>
  text.length <= head + note.length ? text : `${text.slice(0, head)}${note}`;

/** How much of an item goes to the model. Pictures do not count; there is a limit for their number. */
export function sizeOf({ message }: Item): number {
  if (message.role === "user") return message.text.length;
  if (message.role === "results") return message.results.reduce((sum, r) => sum + r.text.length, 0);
  return message.raw === undefined
    ? message.calls.reduce((sum, c) => sum + c.input.length, message.text.length)
    : JSON.stringify(message.raw).length;
}

const resultsInWords = (results: readonly AgentResult[]): Item => ({
  results,
  message: {
    role: "user",
    text: `[Results of the tools]\n${results.map((r) => `${r.name}: ${r.text}`).join("\n")}`,
  },
});

/** Calls and results as plain text, which every provider takes without the thinking that belonged to them. */
export function inWords(item: Item): Item {
  const { message } = item;
  if (message.role === "results") return resultsInWords(message.results);
  if (message.role === "user") return item;
  const used = `(Tools used: ${message.calls.map((c) => meant(c).name).join(", ")})`;
  const text = message.calls.length === 0 ? message.text : [message.text, used].filter(Boolean).join("\n\n");
  return { message: { role: "assistant", text, calls: [] } };
}

/** The newest results stay whole as long as they fit together. */
function fitting(results: readonly AgentResult[]): AgentResult[] {
  let left: number = ASSISTANT_LIMITS.shortenedChars;
  return results.map((r) => {
    const text = cut(r.text, left, TOO_MUCH);
    left = Math.max(0, left - text.length);
    return { ...r, text };
  });
}

/**
 * The chat so far in fewer characters. All of it becomes plain text, because a model's thinking is good only as long
 * as nothing before it has changed. Then, from the oldest on and only until it is short enough: what tools returned,
 * long messages, whole messages. The person's last message and the newest results stay.
 */
export function shortened(all: readonly Item[]): Item[] {
  const items = all.map(inWords);
  const newest = items.length - 1;
  const asked = items.findLastIndex((item) => item.person);
  if (items[newest]?.results) items[newest] = resultsInWords(fitting(items[newest].results));
  let size = items.reduce((sum, item) => sum + sizeOf(item), 0);
  const enough = () => size <= ASSISTANT_LIMITS.shortenedChars;
  const put = (at: number, item: Item) => {
    size += sizeOf(item) - sizeOf(items[at]!);
    items[at] = item;
  };

  for (let i = 0; i < newest && !enough(); i++) {
    const { results } = items[i]!;
    if (results)
      put(i, resultsInWords(results.map((r) => ({ ...r, text: cut(r.text, RESULT_HEAD, RESULT_CUT) }))));
  }
  for (let i = 0; i < asked && !enough(); i++) {
    const item = items[i]!;
    if (!item.results && item.message.role !== "results")
      put(i, { ...item, message: { ...item.message, text: cut(item.message.text, TEXT_HEAD, TEXT_CUT) } });
  }
  let first = 0;
  // A chat begins with the person's words.
  while (first < asked && (!enough() || !items[first]!.person)) size -= sizeOf(items[first++]!);
  const start = items[first];
  if (first > 0 && start?.message.role === "user")
    items[first] = { ...start, message: { ...start.message, text: `${BEGINNING}${start.message.text}` } };
  return items.slice(first);
}
