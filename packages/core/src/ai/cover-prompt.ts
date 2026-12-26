/**
 * The prompt for a cover picture, built in one place so the panel can show it exactly as the server sends it.
 * No imports from the server side: the browser uses this file too.
 */

export const COVER_LIMITS = { titleChars: 300, descriptionChars: 1_000, instructionChars: 1_000 } as const;

/** The fixed part. Pictures of words come out misspelled, and a made-up logo or screenshot would claim something. */
export const COVER_INSTRUCTION =
  "Make a wide cover picture for a blog post, in landscape format 16:9. " +
  "Show one clear subject that fits the post, with calm space around it. " +
  "No words, letters, numbers, logos, brand names, screenshots or watermarks in the picture.";

export type CoverInput = {
  title?: string | undefined;
  description?: string | undefined;
  /** What the person wants to see. */
  instruction?: string | undefined;
};

/** Whether there is anything to make a picture of. */
export const coverHasSubject = (input: CoverInput): boolean =>
  [input.title, input.description, input.instruction].some((part) => part?.trim());

export function composeCoverPrompt(input: CoverInput): string {
  const parts = [COVER_INSTRUCTION];
  const title = input.title?.trim();
  if (title) parts.push(`Title of the post: ${title}`);
  const description = input.description?.trim();
  if (description) parts.push(`What the post is about: ${description}`);
  const own = input.instruction?.trim();
  if (own) parts.push(`The person's instruction: ${own}`);
  return parts.join("\n\n");
}
