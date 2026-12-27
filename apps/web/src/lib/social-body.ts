import type { PostInput } from "@studio/networks/publishing/posts";

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];

/** The composer's request body as the core expects it. Unknown fields are dropped; the core cleans the rest. */
export function postInputFrom(body: Record<string, unknown>): PostInput {
  return {
    mainText: typeof body.mainText === "string" ? body.mainText : "",
    link: typeof body.link === "string" ? body.link : null,
    mediaIds: strings(body.mediaIds),
    variants: (body.variants ?? {}) as PostInput["variants"],
    accountIds: strings(body.accountIds),
    firstComment: typeof body.firstComment === "string" ? body.firstComment : null,
    shortLinks: body.shortLinks === true,
  };
}
