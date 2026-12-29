import type { PostChange } from "./markdown";

export const DOC_MESSAGES = {
  notFound: "That doc does not exist, or somebody keeps it for themselves.",
  placeGone: "The doc you want to put it in does not exist any more. Choose another place.",
  intoItself: "A doc cannot go into itself or into a doc inside it.",
  locked: "This doc is locked. Nobody can change it until it is unlocked.",
  lockedInside: (title: string) => `"${title}" inside it is locked. Unlock it first, or move it out.`,
  willBeShared: "Only you see this doc now. In a doc of the team, everybody who works with docs sees it.",
  othersWrote:
    "Others wrote docs that are part of this, so it cannot be only for you. Copy what you need into a doc of your own.",
  unknown: "This text has something a doc cannot hold. Reload the page and try again.",
  behind: "This doc was changed since it was read, so nothing was overwritten.",
  tooLarge: "This doc is too large. Move a part of it into a doc inside.",
  versionGone: "That version does not exist any more.",
  templateShared: "Only you see this doc. As a template, everybody who works with docs can read its text.",
  templateTable: "A table cannot be a template. Make a copy of it: it has the same columns and views.",
  templateGone: "That template does not exist any more.",
  templateName: "Give the template a name.",
  rowStays: "A row stays in its table. Move the table, or copy the text into a doc.",
  tableGone: "This table does not exist any more, or somebody keeps it for themselves.",
  tableLocked: "This table is locked. Nobody can change it until it is unlocked.",
  rowLocked: "The table of this row is locked. Unlock the table, and its rows can be changed again.",
  tablesLinked: (one: string, other: string) =>
    `The tables "${one}" and "${other}" are linked, so the same people have to see both. Delete the column that links them first, or put both tables into one doc.`,
  tableFull: "A table holds 5,000 rows. Delete some, or start another table.",
  rowTableGone: "The table of this row was deleted. Bring the table back first.",
  commentNeeded: "Write something first.",
  commentLong: "Keep a comment under 4,000 characters.",
  commentGone: "That comment does not exist any more.",
  commentKept: "Only your own comments can be deleted, and only while nobody has answered.",
} as const;

/** What a blog post holds differently than the doc it is made from. */
export const POST_CHANGE_TEXT: Record<PostChange, string> = {
  to_dos: "To-dos become a list.",
  toggles: "Toggles stand open: their title as bold words, what is inside below it.",
  notes: "Notes become quotes.",
  lines: "Lines across the page are left out.",
  crossed_out: "Crossed out words are plain words.",
  pictures: "Pictures this app cannot use are left out.",
  studio_blocks: "Links to docs, posts and ideas, and tables with their rows, are left out.",
  mentions: "Names of people, docs and posts are plain words.",
};

export type DocFailure = { ok: false; status: number; code: string; message: string };
export const fail = (status: number, code: string, message: string): DocFailure => ({
  ok: false,
  status,
  code,
  message,
});
/** Why a text was not taken. */
export const docRefused = (reason: "unknown" | "too_large"): DocFailure =>
  reason === "too_large"
    ? fail(413, "too_large", DOC_MESSAGES.tooLarge)
    : fail(400, "unknown", DOC_MESSAGES.unknown);
export const docNotFound = (): DocFailure => fail(404, "not_found", DOC_MESSAGES.notFound);
export const docLocked = (): DocFailure => fail(409, "locked", DOC_MESSAGES.locked);
