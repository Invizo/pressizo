import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mockAiUrls } from "../../../../tools/mock-servers/src/ai/urls";
import { listRequests, resetAll } from "../../../../tools/mock-servers/src/state";
import { startMockServer } from "../../../../tools/mock-servers/src/testing";
import type { AiProviderId } from "./catalogue";
import type { AgentAnswer, AgentMessage, AiProvider } from "./provider";
import { createAiProviders } from "./providers";

let mock: Awaited<ReturnType<typeof startMockServer>>;
let providers: Record<AiProviderId, AiProvider>;
beforeAll(async () => {
  mock = await startMockServer({ port: 0 });
  providers = createAiProviders(mockAiUrls(mock.url));
});
afterAll(() => mock.close());
beforeEach(() => resetAll());

const MODELS: [AiProviderId, string][] = [
  ["anthropic", "claude-mock"],
  ["openai", "mock-model"],
  ["deepseek", "deepseek-mock-flash"],
  ["glm", "glm-5.4"],
  ["commandcode", "gpt-mock"],
  ["commandcode", "claude-mock"],
  ["openrouter", "anthropic/claude-mock"],
];
const TOOLS = [
  { name: "list_posts", description: "Lists posts.", input: { type: "object", properties: {} } },
  { name: "get_post", description: "Reads a post.", input: { type: "object", properties: {} } },
];

async function talk(id: AiProviderId, model: string, messages: AgentMessage[], credential = "sk-mock-ok") {
  let text = "";
  let answer: AgentAnswer | undefined;
  const request = { credential, model, instruction: "Help.", tools: TOOLS, messages };
  for await (const piece of providers[id].converse(request)) {
    if ("text" in piece) text += piece.text;
    else answer = piece.answer;
  }
  return { text, answer: answer! };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the test reads deep into six different formats
const sent = () => listRequests({}).at(-1)!.body as Record<string, any>;

describe.each(MODELS)("a conversation with tools at %s (%s)", (id, model) => {
  const ask: AgentMessage = {
    role: "user",
    text: 'use list_posts {"search":"stock \\"sale\\""}\nuse get_post {"id":"1"}\nthen\nuse get_post {"id":"$id"}',
  };

  it("gives the text in pieces and the calls whole, and takes the results back with its own thinking", async () => {
    const first = await talk(id, model, [ask]);
    expect(first.text).toBe("Looking at it now.");
    expect(first.answer.text).toBe(first.text);
    expect(first.answer.calls.map((c) => [c.name, JSON.parse(c.input)])).toEqual([
      ["list_posts", { search: 'stock "sale"' }],
      ["get_post", { id: "1" }],
    ]);

    const results = (answer: AgentAnswer, text: string): AgentMessage => ({
      role: "results",
      results: answer.calls.map((c) => ({ id: c.id, name: c.name, text, failed: false })),
    });
    const history: AgentMessage[] = [
      ask,
      { role: "assistant", ...first.answer },
      results(first.answer, '{"id":"abc"}'),
    ];
    const second = await talk(id, model, history);
    expect(second.answer.calls.map((c) => JSON.parse(c.input))).toEqual([{ id: "abc" }]);

    const third = await talk(id, model, [
      ...history,
      { role: "assistant", ...second.answer },
      results(second.answer, "all good"),
    ]);
    expect(third.text).toBe("The Studio said: all good");
    expect(third.answer.calls).toEqual([]);
    // The thinking of the first answer went back with it.
    expect(JSON.stringify(sent())).toMatch(/"signature":"mock"|"encrypted_content":"mock"|The mock thinks/);
  });

  it("answers without tools, and builds an earlier answer again when its own form is not there", async () => {
    const { text, answer } = await talk(id, model, [
      { role: "user", text: "Hello" },
      { role: "assistant", text: "Hi.", calls: [] },
      { role: "user", text: "What now?" },
    ]);
    expect(text).toBe("Suggestion: What now?");
    expect(answer.calls).toEqual([]);
    expect(JSON.stringify(sent())).toContain("Hi.");
  });

  it("sends a picture beside the words", async () => {
    const { text } = await talk(id, model, [
      { role: "user", text: "What is this?", pictures: [{ mime: "image/jpeg", data: "QUJD" }] },
    ]);
    expect(text).toBe("Suggestion: What is this?");
    const { content } = (sent().messages ?? sent().input).at(-1);
    expect(content).toHaveLength(2);
    expect(JSON.stringify(content)).toMatch(
      /"data:image\/jpeg;base64,QUJD"|"media_type":"image\/jpeg","data":"QUJD"/,
    );
  });

  it("throws the Studio's own error when the provider refuses or breaks off", async () => {
    const hello: AgentMessage[] = [{ role: "user", text: "Hello again to you" }];
    await expect(talk(id, model, hello, "wrong")).rejects.toMatchObject({ kind: "invalid_key" });
    await expect(talk(id, model, hello, "sk-mock-breaks")).rejects.toMatchObject({ kind: "unreachable" });
  });
});

it("asks Claude again without the thinking when it no longer fits the conversation", async () => {
  const raw = [
    { type: "thinking", thinking: "", signature: "from another conversation" },
    { type: "text", text: "Hi." },
  ];
  const { text } = await talk("anthropic", "claude-mock", [
    { role: "user", text: "Hello" },
    { role: "assistant", text: "Hi.", calls: [], raw },
    { role: "user", text: "Go on" },
  ]);
  expect(text).toBe("Suggestion: Go on");
  expect(sent().messages[1]).toEqual({ role: "assistant", content: [{ type: "text", text: "Hi." }] });
});

it("lets Claude keep the instruction and the tools in its cache", async () => {
  await talk("anthropic", "claude-mock", [{ role: "user", text: "Hello" }]);
  expect(sent().system).toEqual([{ type: "text", text: "Help.", cache_control: { type: "ephemeral" } }]);
  expect(sent().tools[0]).toMatchObject({ name: "list_posts", eager_input_streaming: true });
  // Another service with the same format gets only the plain fields.
  await talk("commandcode", "claude-mock", [{ role: "user", text: "Hello" }]);
  expect(sent()).not.toHaveProperty("cache_control");
  expect(sent().tools[0]).not.toHaveProperty("eager_input_streaming");
});
