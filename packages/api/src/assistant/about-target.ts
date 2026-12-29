import type { ToolCaller } from "@studio/core/tools/guard";
import type { ChangeField } from "@studio/core/assistant/types";
import type { Db } from "@studio/core/db/client";
import { EVERYTHING } from "../catalogue";
import type { Operation, StudioDeps } from "../operation";
import { runOperation, type CallError } from "../run";

/** What the files about cards share: reading the Studio for a card, and the item a change is about. */

export type Data = Record<string, unknown>;
export type Target = {
  item: string | null;
  link: string | null;
  /** The values now, under the names of the input's fields. */
  before: Data;
  revision: string | null;
  /** What would happen that the input alone does not say. */
  also?: ChangeField[];
  /** Fields that the item or `also` says already. */
  said?: string[];
};
export type Found = Target | { error: CallError };
export type FindTarget = (r: Reader, input: Data, operation: Operation) => Promise<Found>;

export const NOTHING: Target = { item: null, link: null, before: {}, revision: null };
export const missing = (what: string): { error: CallError } => ({
  error: { code: "not_found", message: `${what} was not found.`, requestId: null },
});

const MAX_ITEM = 90;
export const short = (text: string, max = MAX_ITEM) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= max ? line : `${line.slice(0, max - 3).trimEnd()}...`;
};
export const nameIn = (rows: Data[], key: string, value: unknown, name: (row: Data) => string) => {
  const row = rows.find((r) => r[key] === value);
  return row ? name(row) : String(value);
};

const MAX_VALUE = 100_000;
/** What a card shows of a value and of the one before. Of long ones it begins near the first difference. */
export function shown(before: string | null, after: string): { before: string | null; after: string } {
  let from = 0;
  if (before !== null && before.slice(0, MAX_VALUE) === after.slice(0, MAX_VALUE)) {
    while (from < before.length && before[from] === after[from]) from++;
    from = from < MAX_VALUE ? 0 : from - 500;
  }
  const part = (text: string) => {
    const left = text.length - from - MAX_VALUE;
    return `${from > 0 ? "(The beginning is the same.)\n" : ""}${text.slice(from, from + MAX_VALUE)}${
      left > 0 ? `\n(${left.toLocaleString("en-GB")} more characters)` : ""
    }`;
  };
  return { before: before === null ? null : part(before), after: part(after) };
}

/** Reads through the catalogue, so the member's permissions and apps decide what a card may show. */
export function reader(studio: StudioDeps, caller: ToolCaller) {
  const lists = new Map<string, Promise<Data[]>>();
  const single = new Map<string, Promise<Data>>();
  const read = (name: string, input: Data) =>
    runOperation(
      studio,
      caller,
      EVERYTHING.find((o) => o.name === name)!,
      input,
    );
  async function all(name: string, input: Data, key: string): Promise<Data[]> {
    const found: Data[] = [];
    let cursor: string | null = null;
    do {
      const page = await read(name, { ...input, limit: 100, ...(cursor ? { cursor } : {}) });
      if (!page.ok) break;
      found.push(...(page.data[key] as Data[]));
      cursor = page.data.nextCursor as string | null;
    } while (cursor && found.length < 2_000);
    return found;
  }
  const once = (name: string, load: () => Promise<Data[]>) => {
    if (!lists.has(name)) lists.set(name, load());
    return lists.get(name)!;
  };
  /** The whole answer of a read without an input. Empty for a member who may not have it. */
  const whole = (name: string) => {
    if (!single.has(name))
      single.set(
        name,
        read(name, {}).then((answer) => (answer.ok ? answer.data : {})),
      );
    return single.get(name)!;
  };
  /** One list out of such an answer. */
  const rows = async (name: string, key: string) => ((await whole(name))[key] as Data[] | undefined) ?? [];
  return {
    studio,
    caller,
    read,
    all,
    whole,
    rows,
    docs: () => once("docs", () => all("list_docs", {}, "items")),
    /** A comment on a doc or an answer to one, when it is still there. */
    async comment(id: string, commentId: string): Promise<Data | null> {
      const threads = await once(`comments ${id}`, () => all("list_doc_comments", { id }, "items"));
      const every = threads.flatMap((t) => [t, ...(t.answers as Data[])]);
      return every.find((c) => c.id === commentId) ?? null;
    },
    accounts: () => once("accounts", () => all("list_social_accounts", {}, "items")),
    ideas: () => once("ideas", () => all("list_ideas", {}, "items")),
    skills: () => once("skills", () => all("list_writing_skills", {}, "items")),
    apps: () => rows("studio_info", "apps"),
  };
}
export type Reader = ReturnType<typeof reader>;

class TakenBack extends Error {}

/**
 * Does a change in a transaction, looks at what came of it, and takes it back. Only for operations that work in the
 * database of the Studio alone: what goes out to a network or a storage cannot be taken back.
 */
export async function tryOut<T>(
  { studio, caller }: Reader,
  operation: Operation,
  input: Data,
  look: (then: Reader, answer: Data) => Promise<T>,
): Promise<T | { error: CallError }> {
  let seen: T | { error: CallError } | undefined;
  try {
    await studio.db.transaction(async (tx) => {
      const trial = { ...studio, db: tx as unknown as Db };
      const answer = await runOperation(trial, caller, operation, input);
      seen = answer.ok ? await look(reader(trial, caller), answer.data) : { error: answer.error };
      throw new TakenBack();
    });
  } catch (error) {
    if (!(error instanceof TakenBack)) throw error;
  }
  return seen!;
}
