/**
 * What is sent to the provider, built in one place so the panel can show it exactly as the server sends it.
 * No imports from the server side: the browser uses this file too.
 */

export const AI_ACTIONS = ["draft", "rewrite", "shorten"] as const;
export type AiAction = (typeof AI_ACTIONS)[number];

/** Work for the content plan: a whole post or an outline from an idea, and ideas from a theme. */
export const PLAN_ACTIONS = [
  "blog_post",
  "social_post",
  "blog_outline",
  "social_outline",
  "idea_list",
] as const;
export type PlanAction = (typeof PLAN_ACTIONS)[number];

export const AI_LIMITS = {
  textChars: 20_000,
  instructionChars: 1_000,
  skillChars: 8_000,
  /** Above the longest text limit of any network; Facebook takes 63,206. */
  maxCharsCeiling: 100_000,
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

/**
 * The same for the content plan. The labels at the top of a blog post are what parseBlogDraft (plan/blog-draft.ts)
 * reads; the shape of an outline and of a list of ideas is what plan/outline.ts reads.
 */
export const PLAN_INSTRUCTION: Record<PlanAction, string> = {
  blog_post:
    "Write a blog post from the idea the person gives you. " +
    'Start with a line "Title: " and the title, then a line "Description: " and one or two sentences of at most 150 characters, ' +
    "then an empty line, then the post in Markdown with ## headings. No images, tables or HTML. " +
    "If the idea has an outline, use its headings in its order. " +
    "Do not add facts, names, numbers or quotes the person did not give you.",
  social_post:
    "Write one social media post from the idea the person gives you. " +
    "Reply with the post only, as plain text: no Markdown, no preamble, no quotation marks. " +
    "If the idea has an outline, make its points in its order, without the headings. " +
    "Do not add facts, names, numbers or quotes the person did not give you.",
  blog_outline:
    "Write an outline for a blog post from the idea the person gives you: 4 to 7 headings in the order of the post. " +
    'Reply with the outline only: each heading on a line that starts with "## ", and under it one sentence of at most 120 characters ' +
    "that says what to write there. Do not add facts, names, numbers or quotes the person did not give you.",
  social_outline:
    "Write an outline for one short social media post from the idea the person gives you: 2 to 4 points, the opening line first. " +
    'Reply with the outline only: each point on a line that starts with "## ", and under it one sentence of at most 120 characters ' +
    "that says what to write there. Do not add facts, names, numbers or quotes the person did not give you.",
  idea_list:
    "Suggest 6 ideas for posts about the theme the person gives you, each clearly different from the others. " +
    "Reply with the ideas only, one on each line: a title of at most 80 characters, a colon, and one sentence that says what the post would cover. " +
    "No colon inside a title. Do not add facts, names, numbers or quotes the person did not give you.",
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
  ({ ...FIXED_INSTRUCTION, ...PLAN_INSTRUCTION })[action];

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
