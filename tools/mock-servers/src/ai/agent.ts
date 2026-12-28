/**
 * What the fake models do in a conversation with tools. The person's message says it, so a test decides:
 *   use <tool> <json>   calls the tool with this input; several lines are several calls at once
 *   then                what follows is done after the results of the calls before it
 * `$id` and `$revision` in the input stand for those of the last result. After the last step, or without any, the model
 * answers with text: what the last result said, or the person's first line.
 */
export type MockCall = { id: string; name: string; input: string };
/** The conversation since the person last wrote, whatever the provider's format. */
export type MockTurn = { said: string; step: number; result: string | null };

type Item = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value ?? ""));

/** Reads the messages of any of the three formats: Claude's, OpenAI's items, and the chat API's. */
export function turnOf(messages: readonly unknown[]): MockTurn {
  const items = messages as readonly Item[];
  const start = items.findLastIndex((m) => m.role === "user" && typeof m.content === "string");
  const turn: MockTurn = { said: text(items[start]?.content), step: 0, result: null };
  let calling = false;
  for (const item of items.slice(start + 1)) {
    const parts = Array.isArray(item.content) ? (item.content as Item[]) : [];
    const calls =
      Array.isArray(item.tool_calls) ||
      item.type === "function_call" ||
      parts.some((p) => p.type === "tool_use");
    // OpenAI has one item for each call, so calls in a row are one step.
    if (calls && !calling) turn.step += 1;
    calling = calls;
    const result = parts.findLast((p) => p.type === "tool_result");
    if (result) turn.result = text(result.content);
    if (item.role === "tool") turn.result = text(item.content);
    if (item.type === "function_call_output") turn.result = text(item.output);
  }
  return turn;
}

export function mockAnswer({ said, step, result }: MockTurn): { text: string; calls: MockCall[] } {
  const now = said.split(/^then$/m)[step] ?? "";
  const known = (field: string) =>
    new RegExp(`"${field}":"([^"]+)"`).exec(result ?? "")?.[1] ?? `no-${field}`;
  const calls = [...now.matchAll(/^use (\w+) ?(.*)$/gm)].map(([, name, input], i) => ({
    id: `call_mock_${step}_${i}`,
    name: name!,
    input: (input || "{}").replaceAll("$id", known("id")).replaceAll("$revision", known("revision")),
  }));
  if (calls.length > 0) return { text: "Looking at it now.", calls };
  if (result !== null) return { text: `The Studio said: ${result.slice(0, 400)}`, calls };
  // The Studio puts the time and the page in brackets before the person's words.
  return {
    text: `Suggestion: ${
      said
        .replace(/^\[.*\]\n+/, "")
        .trim()
        .split("\n")[0]
    }`,
    calls,
  };
}
