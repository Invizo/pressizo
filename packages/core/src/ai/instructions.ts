/**
 * What is sent to the provider, built in one place so the panel can show it exactly as the server sends it.
 * No imports from the server side: the browser uses this file too.
 */

export const AI_ACTIONS = ["draft", "rewrite", "shorten"] as const;
export type AiAction = (typeof AI_ACTIONS)[number];

/** Writing a whole post from an idea in the content plan. */
export const PLAN_ACTIONS = ["blog_post", "social_post"] as const;
export type PlanAction = (typeof PLAN_ACTIONS)[number];

export const AI_LIMITS = {
  textChars: 20_000,
  instructionChars: 1_000,
  skillChars: 8_000,
  maxCharsCeiling: 10_000,
  /** Follow-up messages in one chat, and all answers sent back with them. */
  turns: 20,
  turnsChars: 60_000,
} as const;

/** The fixed system instruction for each button. The person cannot change it; the panel shows it. */
export const FIXED_INSTRUCTION: Record<AiAction, string> = {
  draft:
    "Write the text the person asks for. Reply with the text only: no preamble, no quotation marks, no headings unless asked. " +
    "Do not add facts, names, numbers or quotes the person did not give you.",
  rewrite:
    "Rewrite the text you are given so it reads better. Keep its meaning, facts and names. " +
    "Reply with the rewritten text only: no preamble, no quotation marks.",
  shorten:
    "Make the text you are given shorter. Keep its meaning, facts and names, and cut filler. " +
    "Reply with the shortened text only: no preamble, no quotation marks.",
};

/** The same for a post written from an idea. The labels at the top are what parseBlogDraft (plan/blog-draft.ts) reads. */
export const PLAN_INSTRUCTION: Record<PlanAction, string> = {
  blog_post:
    "Write a blog post from the idea the person gives you. " +
    'Start with a line "Title: " and the title, then a line "Description: " and one or two sentences of at most 150 characters, ' +
    "then an empty line, then the post in Markdown with ## headings. No images, tables or HTML. " +
    "Do not add facts, names, numbers or quotes the person did not give you.",
  social_post:
    "Write one social media post from the idea the person gives you. " +
    "Reply with the post only, as plain text: no Markdown, no preamble, no quotation marks. " +
    "Do not add facts, names, numbers or quotes the person did not give you.",
};

export const NO_TEXT_NOTE = "There is no existing text. Write new text from the instruction.";

/** Added once the person asks for a change to an answer. */
export const FOLLOW_UP_NOTE =
  "When the person asks for a change to your answer, reply with the whole new text only, not with comments about it.";

/** One follow-up in a chat: the answer the person had, and what they asked next. */
export type AiTurn = { answer: string; ask: string };
export type AiMessage = { role: "user" | "assistant"; text: string };

export type SuggestInput = {
  action: AiAction | PlanAction;
  instruction?: string | undefined;
  text?: string | undefined;
  maxChars?: number | undefined;
  /** The instructions of a writing skill saved in the Studio. */
  skill?: string | undefined;
  turns?: readonly AiTurn[] | undefined;
};

const fixedFor = (action: AiAction | PlanAction): string =>
  action === "blog_post" || action === "social_post" ? PLAN_INSTRUCTION[action] : FIXED_INSTRUCTION[action];

/** What the provider receives: the instruction and the messages. `text` is the first message. */
export function composeRequest(input: SuggestInput): {
  instruction: string;
  text: string;
  messages: AiMessage[];
} {
  const turns = input.turns ?? [];
  const parts = [fixedFor(input.action)];
  if (turns.length > 0) parts.push(FOLLOW_UP_NOTE);
  if (input.maxChars) parts.push(`The result must be at most ${input.maxChars} characters long.`);
  const skill = input.skill?.trim();
  if (skill) parts.push(`Follow this writing skill:\n${skill}`);
  const own = input.instruction?.trim();
  if (own) parts.push(`The person's instruction: ${own}`);
  const text = input.text?.trim() || NO_TEXT_NOTE;
  const messages: AiMessage[] = [
    { role: "user", text },
    ...turns.flatMap(({ answer, ask }): AiMessage[] => [
      { role: "assistant", text: answer },
      { role: "user", text: ask },
    ]),
  ];
  return { instruction: parts.join("\n\n"), text, messages };
}
