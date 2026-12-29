import type { DocNames } from "@studio/core/docs/names";
import type { MentionKind } from "@studio/core/docs/schema";
import { formatInZone, toLocalInput } from "@studio/core/blog/time";
import { docsText as t } from "../docs-text";

export type NameKind = keyof DocNames;
export type NameOf<K extends NameKind> = DocNames[K][string];

/**
 * Titles and states behind the numbers in an open doc (design.md, D17). They are read again while the doc is open, so
 * a renamed doc or a published post shows as it is now.
 */
export class NamesStore {
  private readonly listeners = new Set<() => void>();
  private asked: ReturnType<typeof setTimeout> | null = null;
  /** What was asked for and did not come, so a number nobody knows is not asked for again and again. */
  private readonly missing = new Set<string>();
  private readonly waiting = new Set<() => void>();

  constructor(
    private names: DocNames,
    private readonly load: () => Promise<DocNames | null>,
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  readonly all = (): DocNames => this.names;

  of<K extends NameKind>(kind: K, id: string): NameOf<K> | undefined {
    const name = (this.names[kind] as Record<string, NameOf<K>>)[id];
    if (name === undefined && !this.missing.has(`${kind} ${id}`)) {
      this.missing.add(`${kind} ${id}`);
      this.soon();
    }
    return name;
  }

  /** What was just chosen from a list is known before the server has the text it stands in. */
  learn<K extends NameKind>(kind: K, id: string, name: NameOf<K>): void {
    this.names = { ...this.names, [kind]: { ...this.names[kind], [id]: name } };
    this.tell();
  }

  async refresh(): Promise<void> {
    const fresh = await this.load();
    if (!fresh) return;
    const joined = { ...this.names };
    for (const kind of Object.keys(fresh) as NameKind[])
      Object.assign(joined, { [kind]: { ...this.names[kind], ...fresh[kind] } });
    if (JSON.stringify(joined) === JSON.stringify(this.names)) return;
    this.names = joined;
    this.tell();
  }

  /** The server has the text now, so it can answer for what was put in since. */
  saved(): void {
    for (const run of this.waiting) run();
    if (this.missing.size === 0) return;
    this.missing.clear();
    this.soon();
  }

  /** For a block that shows more than a name, such as a table that came back with an undo. */
  whenSaved(run: () => void): () => void {
    this.waiting.add(run);
    return () => this.waiting.delete(run);
  }

  stop(): void {
    if (this.asked) clearTimeout(this.asked);
    this.listeners.clear();
  }

  private soon(): void {
    this.asked ??= setTimeout(() => {
      this.asked = null;
      void this.refresh();
    }, 400);
  }

  private tell(): void {
    for (const listener of this.listeners) listener();
  }
}

export type DayUse = { zone: string; now: Date };

/** "Today", "Mon 4 Jan", and with the year when it is another one. */
export function dayName(day: string, { zone, now }: DayUse): string {
  const today = toLocalInput(now, zone).slice(0, 10);
  if (day === today) return t.mention.today;
  if (day === addDays(today, 1)) return t.mention.tomorrow;
  if (day === addDays(today, -1)) return t.mention.yesterday;
  const pattern = day.slice(0, 4) === today.slice(0, 4) ? "EEE d MMM" : "EEE d MMM yyyy";
  return formatInZone(new Date(`${day}T12:00:00Z`), "UTC", pattern);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export type Named = { words: string; href: string | null; quiet: boolean };

/** What a mention says to this member, and where it leads. */
export function mentionName(kind: MentionKind, id: string, names: NamesStore, day: DayUse): Named {
  const gone = { words: t.mention.goneOf[kind], href: null, quiet: true };
  if (kind === "day") return { words: dayName(id, day), href: null, quiet: false };
  if (kind === "person") {
    const person = names.of("people", id);
    if (!person) return { ...gone, words: t.mention.loading };
    return person.state === "ok" ? { words: person.name, href: null, quiet: false } : gone;
  }
  const found = kind === "doc" ? names.of("docs", id) : names.of(kind, id);
  if (!found) return { ...gone, words: t.mention.loading };
  if (found.state === "not_allowed") return { ...gone, words: t.mention.notAllowed };
  if (found.state === "gone") return gone;
  const words = found.title || (kind === "doc" ? t.untitled : t.post.untitled);
  return { words, href: hrefOf(kind, id), quiet: false };
}

export const hrefOf = (kind: "doc" | "blog" | "social", id: string) =>
  kind === "doc" ? `/docs/${id}` : kind === "blog" ? `/posts/${id}` : `/compose?post=${id}`;
