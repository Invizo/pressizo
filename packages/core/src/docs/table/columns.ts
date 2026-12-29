import { isDay, isUuid } from "../schema";

/**
 * The kinds of columns a table can have. Everything that is special about a kind stands in KINDS: which values it
 * takes, what they are in words, and what it makes of words. The browser and the server use the same functions.
 */

export const COLUMN_KINDS = [
  "text",
  "number",
  "choice",
  "choices",
  "person",
  "date",
  "tick",
  "link",
  "post",
  "rows",
] as const;
export type ColumnKind = (typeof COLUMN_KINDS)[number];

export const CHOICE_TONES = ["neutral", "info", "ok", "warn", "crit"] as const;
export type ChoiceTone = (typeof CHOICE_TONES)[number];
export type Choice = { id: string; name: string; tone: ChoiceTone };

export type Column = {
  id: string;
  kind: ColumnKind;
  name: string;
  /** Of "choice" and "choices", in their order. */
  choices?: Choice[];
  /** Of "rows": the other table, the number both columns share, and which side of the pairs this table is. */
  table?: string;
  link?: string;
  side?: "a" | "b";
};

/** A tick box is `true` or has no value. A post is "blog:<number>" or "social:<number>". */
export type CellValue = string | number | true | string[];
export type RowValues = Record<string, CellValue>;

export const TABLE_LIMITS = {
  /** Beside the name. */
  columns: 40,
  rows: 5_000,
  views: 20,
  choices: 100,
  filters: 10,
  /** Rows of another table in one cell. */
  links: 100,
  /** Rows sent at a time. */
  page: 100,
  /** Rows in each column of a board at first. */
  boardPage: 50,
  /** Rows of one month in a calendar. */
  month: 500,
  name: 80,
  text: 2_000,
} as const;

/** The name of a row is the title of its doc, and not a value. Views call it by this. */
export const NAME_COLUMN = "name";

export const VALUE_MESSAGES = {
  text: `Keep it under ${TABLE_LIMITS.text.toLocaleString("en")} characters.`,
  number: "This needs a number, such as 12 or 12.5.",
  choice: "This is not one of the choices of the column.",
  person: "This needs somebody of the team.",
  date: "This needs a date, such as 2026-12-24.",
  tick: "This needs yes or no.",
  link: "This needs the address of a website, such as example.com.",
  post: "This needs a post of the Studio.",
  rows: "This needs rows of the other table.",
} as const;

export type ReadValue = { ok: true; value: CellValue | null } | { ok: false; message: string };
const good = (value: CellValue | null): ReadValue => ({ ok: true, value });
const bad = (message: string): ReadValue => ({ ok: false, message });

const tidy = (words: string) => words.replace(/\s+/g, " ").trim();
const same = (a: string, b: string) => tidy(a).toLowerCase() === tidy(b).toLowerCase();

/** "1,200", "1200.50", "1 200,50" and "1.200,50 €". One point is always the sign before the decimals. */
export function numberFrom(words: string): number | null {
  const plain = words.replace(/[\s\u00a0\u202f'’]/g, "").replace(/^([+-]?)[€$£¥]|[€$£¥%]$/g, "$1");
  if (plain.length > 64 || !/^[+-]?[\d.,]+$/.test(plain) || !/\d/.test(plain)) return null;
  const [points, commas] = [plain.split(".").length - 1, plain.split(",").length - 1];
  const groups = (sign: string) => new RegExp(`^[+-]?\\d{1,3}(\\${sign}\\d{3})+$`);
  let whole = plain;
  if (points > 0 && commas > 0) {
    const [group, last] = plain.lastIndexOf(",") > plain.lastIndexOf(".") ? [".", ","] : [",", "."];
    const [front, ...rest] = plain.split(last);
    if (rest.length !== 1 || !groups(group).test(front!) || !/^\d+$/.test(rest[0]!)) return null;
    whole = `${front!.replaceAll(group, "")}.${rest[0]}`;
  } else if (commas > 0) {
    if (groups(",").test(plain)) whole = plain.replaceAll(",", "");
    else if (commas === 1) whole = plain.replace(",", ".");
    else return null;
  } else if (points > 1) {
    if (!groups(".").test(plain)) return null;
    whole = plain.replaceAll(".", "");
  }
  return keptNumber(Number(whole));
}

/** Larger numbers would be stored as something else than what was typed. */
const keptNumber = (n: number): number | null =>
  Number.isFinite(n) && Math.abs(n) <= 1e15 ? Number(n.toPrecision(15)) + 0 : null;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "2026-12-24", "24.12.2026", "24 Dec 2026" and "December 24, 2026". Days with slashes mean two things. */
export function dayFrom(words: string): string | null {
  const text = tidy(words).toLowerCase();
  const on = (year: string, month: number, day: string) => {
    const iso = `${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
    return isDay(iso) ? iso : null;
  };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (m) return on(m[1]!, Number(m[2]), m[3]!);
  m = /^(\d{1,2})\. ?(\d{1,2})\. ?(\d{4})$/.exec(text);
  if (m) return on(m[3]!, Number(m[2]), m[1]!);
  const month = (word: string) => MONTHS.indexOf(word.slice(0, 3)) + 1;
  m = /^(\d{1,2})\.? ([a-z]{3,9})\.?,? (\d{4})$/.exec(text);
  if (m && month(m[2]!)) return on(m[3]!, month(m[2]!), m[1]!);
  m = /^([a-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(text);
  if (m && month(m[1]!)) return on(m[3]!, month(m[1]!), m[2]!);
  return null;
}

/** The address of a website. "example.com" is one too. */
export function addressFrom(words: string): string | null {
  const text = words.trim();
  if (text.length > 2000 || /[\s\\\p{Cc}]/u.test(text)) return null;
  const whole = /^https?:\/\//i.test(text)
    ? text
    : /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?([/?#]|$)/i.test(text)
      ? `https://${text}`
      : null;
  if (!whole) return null;
  try {
    return new URL(whole).hostname ? whole : null;
  } catch {
    return null;
  }
}

const YES = ["yes", "true", "x", "1", "done", "ja", "✓"];
const NO = ["no", "false", "0", "nein", ""];

const POST = /^(blog|social):(.+)$/;
export const isPostRef = (value: unknown): value is string => {
  const m = typeof value === "string" ? POST.exec(value) : null;
  return m !== null && isUuid(m[2]);
};
export function postOf(value: string): { kind: "blog" | "social"; id: string } {
  const m = POST.exec(value)!;
  return { kind: m[1] as "blog" | "social", id: m[2]! };
}

const choiceOf = (column: Column, given: unknown): Choice | undefined =>
  typeof given === "string"
    ? (column.choices?.find((c) => c.id === given) ?? column.choices?.find((c) => same(c.name, given)))
    : undefined;

type Kind = {
  /** Checks what somebody typed or a program sent. Nothing at all empties the cell. */
  read: (column: Column, given: unknown) => ReadValue;
  /** What a value is in words, or null when it has none, as a post and rows of another table. */
  words: (column: Column, value: CellValue, people: ReadonlyMap<string, string>) => string | null;
};

const KINDS: Record<ColumnKind, Kind> = {
  text: {
    read: (_, given) => {
      const words = typeof given === "number" ? String(given) : given;
      if (typeof words !== "string") return bad(VALUE_MESSAGES.text);
      const text = words.replace(/\r\n?/g, "\n").trim();
      return text.length > TABLE_LIMITS.text ? bad(VALUE_MESSAGES.text) : good(text || null);
    },
    words: (_, value) => String(value),
  },
  number: {
    read: (_, given) => {
      const n =
        typeof given === "number" ? keptNumber(given) : typeof given === "string" ? numberFrom(given) : null;
      return n === null ? bad(VALUE_MESSAGES.number) : good(n);
    },
    words: (_, value) => String(value),
  },
  choice: {
    read: (column, given) => {
      const found = choiceOf(column, Array.isArray(given) && given.length === 1 ? given[0] : given);
      return found ? good(found.id) : bad(VALUE_MESSAGES.choice);
    },
    words: (column, value) => choiceOf(column, value)?.name ?? null,
  },
  choices: {
    read: (column, given) => {
      const all = (
        Array.isArray(given) ? given : typeof given === "string" ? choicesIn(column, given) : []
      ).map((one) => choiceOf(column, one));
      if (all.length === 0 && !Array.isArray(given)) return bad(VALUE_MESSAGES.choice);
      if (all.some((c) => !c)) return bad(VALUE_MESSAGES.choice);
      const ids = [...new Set(all.map((c) => c!.id))];
      return good(ids.length > 0 ? ids : null);
    },
    words: (column, value) =>
      (value as string[])
        .map((id) => choiceOf(column, id)?.name)
        .filter(Boolean)
        .join(", ") || null,
  },
  person: {
    read: (_, given) => (isUuid(given) ? good(given) : bad(VALUE_MESSAGES.person)),
    words: (_, value, people) => people.get(value as string) ?? null,
  },
  date: {
    read: (_, given) => {
      const day = typeof given === "string" ? dayFrom(given) : null;
      return day ? good(day) : bad(VALUE_MESSAGES.date);
    },
    words: (_, value) => value as string,
  },
  tick: {
    read: (_, given) => {
      if (typeof given === "boolean") return good(given || null);
      const word = typeof given === "number" ? String(given) : typeof given === "string" ? given : null;
      if (word !== null && YES.some((w) => same(w, word))) return good(true);
      return word !== null && NO.some((w) => same(w, word)) ? good(null) : bad(VALUE_MESSAGES.tick);
    },
    words: () => "Yes",
  },
  link: {
    read: (_, given) => {
      const address = typeof given === "string" ? addressFrom(given) : null;
      return address ? good(address) : bad(VALUE_MESSAGES.link);
    },
    words: (_, value) => value as string,
  },
  post: {
    read: (_, given) => (isPostRef(given) ? good(given) : bad(VALUE_MESSAGES.post)),
    words: () => null,
  },
  // Kept as pairs beside the rows (docs/table/links.ts), never as a value of one of them.
  rows: {
    read: () => bad(VALUE_MESSAGES.rows),
    words: () => null,
  },
};

/** "Berlin, Hamburg" as two choices. A choice whose name has a comma in it is found first. */
function choicesIn(column: Column, words: string): string[] {
  return choiceOf(column, words) ? [words] : words.split(",").map(tidy).filter(Boolean);
}

const isNothing = (given: unknown) =>
  given === null || given === undefined || (typeof given === "string" && given.trim() === "");

/** The value a cell gets, or why it cannot have it. */
export const readValue = (column: Column, given: unknown): ReadValue =>
  isNothing(given) ? good(null) : KINDS[column.kind].read(column, given);

const NOBODY: ReadonlyMap<string, string> = new Map();

/** What a cell says. "" for no value, and for a choice that is not there any more. */
export const valueWords = (
  column: Column,
  value: CellValue | null | undefined,
  people: ReadonlyMap<string, string> = NOBODY,
): string =>
  value === null || value === undefined ? "" : (KINDS[column.kind].words(column, value, people) ?? "");

/** What a cell really has: a choice that was taken away counts as nothing. */
export function heldValue(column: Column, value: unknown): CellValue | null {
  if (value === undefined || value === null || column.kind === "rows") return null;
  if (column.kind === "choices") {
    const kept = Array.isArray(value) ? value.filter((id) => column.choices?.some((c) => c.id === id)) : [];
    return kept.length > 0 ? (kept as string[]) : null;
  }
  const read = KINDS[column.kind].read(column, value);
  return read.ok ? read.value : null;
}

/** Columns a member can turn another one into. Posts and rows of a table have to be chosen one by one. */
export const TURNS_INTO: readonly ColumnKind[] = COLUMN_KINDS.filter(
  (kind) => kind !== "post" && kind !== "rows" && kind !== "person",
);
export const canTurn = (from: ColumnKind, to: ColumnKind): boolean =>
  from !== to && from !== "rows" && from !== "post" && TURNS_INTO.includes(to);

/**
 * A value of one column in a column of another kind, or null when it does not fit. It goes through the words that
 * stood in the cell, so nobody finds something there that they did not read before.
 */
export function turnValue(
  from: Column,
  to: Column,
  value: CellValue,
  people: ReadonlyMap<string, string> = NOBODY,
): CellValue | null {
  if (!canTurn(from.kind, to.kind)) return null;
  if (from.kind === "choice" && to.kind === "choices")
    return choiceOf(to, value) ? [choiceOf(to, value)!.id] : null;
  if (from.kind === "choices" && to.kind === "choice" && (value as string[]).length > 1) return null;
  if (from.kind === "tick" && to.kind === "number") return 1;
  const words = valueWords(from, value, people);
  if (!words) return null;
  const read = readValue(to, words);
  return read.ok ? read.value : null;
}

export const newColumnId = () => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (n) => "abcdefghijklmnopqrstuvwxyz0123456789"[n % 36]).join("");
};

/** The choices a column gets from the words that stand in it now, the most used first. Null when they are too many. */
export function choicesFrom(words: readonly string[]): Choice[] | null {
  const counted = new Map<string, { name: string; n: number }>();
  for (const word of words) {
    const name = tidy(word);
    if (!name || name.length > TABLE_LIMITS.name) continue;
    const key = name.toLowerCase();
    const entry = counted.get(key);
    if (entry) entry.n += 1;
    else counted.set(key, { name, n: 1 });
  }
  if (counted.size > TABLE_LIMITS.choices) return null;
  return [...counted.values()]
    .sort((a, b) => b.n - a.n)
    .map(({ name }) => ({ id: newColumnId(), name, tone: "neutral" }));
}
