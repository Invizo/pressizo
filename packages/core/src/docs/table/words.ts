import type { ChoiceTone, ColumnKind } from "./columns";
import type { Comparison, ViewKind } from "./views";

/** What the parts of a table are called, on its page and on a card of the assistant. */

export const KIND_WORDS: Record<ColumnKind, string> = {
  text: "Text",
  number: "Number",
  choice: "One choice",
  choices: "Several choices",
  person: "Person",
  date: "Date",
  tick: "Tick box",
  link: "Website",
  post: "Post of the Studio",
  rows: "Rows of another table",
};
export const TONE_WORDS: Record<ChoiceTone, string> = {
  neutral: "Grey",
  info: "Blue",
  ok: "Green",
  warn: "Yellow",
  crit: "Red",
};
export const VIEW_WORDS: Record<ViewKind, string> = {
  table: "Table",
  board: "Board",
  calendar: "Calendar",
  list: "List",
};
export const COMPARISON_WORDS: Record<Comparison, string> = {
  contains: "contains",
  contains_not: "does not contain",
  is: "is",
  any_of: "is",
  none_of: "is not",
  over: "is over",
  under: "is under",
  before: "is before",
  after: "is after",
  on: "is ticked",
  off: "is not ticked",
  empty: "is empty",
  filled: "is not empty",
};
