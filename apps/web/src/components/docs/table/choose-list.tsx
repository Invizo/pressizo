"use client";

import type { DocPerson } from "@studio/core/docs/people";
import type { Choice, Column } from "@studio/core/docs/table/columns";
import type { TableRow } from "@studio/core/docs/table/rows";
import type { Found } from "@studio/core/search/search";
import {
  Badge,
  CheckIcon,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@studio/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { docCall } from "../../../lib/docs-api";
import { docPeopleOnce } from "../../../lib/docs-people";
import { docsText } from "../../../lib/docs-text";
import { tablesText as t } from "../../../lib/tables-text";
import { useDocs } from "../docs-context";
import { useTouch } from "../editor/placed";
import { useTable } from "./table-use";

/** A list with a search above it. The words in the search narrow it here, or ask the server for others. */
export function Finder({
  label,
  words,
  onWords,
  empty,
  first,
  children,
}: {
  label: string;
  words: string;
  onWords: (words: string) => void;
  empty: string;
  /** Where the server looks for the words: the number of the first one it found, and null for none. */
  first?: string | null;
  children: ReactNode;
}) {
  const field = useRef<HTMLInputElement>(null);
  const touch = useTouch();
  const asked = first !== undefined;
  // The list marks its first line when the words change. Here the lines come later than the words.
  const [at, setAt] = useState("");
  useEffect(() => setAt(first ?? ""), [first]);
  // On a phone the keyboard would cover the list before anybody has seen it.
  useEffect(() => {
    if (!touch) field.current?.focus();
  }, []);
  return (
    <Command
      label={label}
      shouldFilter={!asked}
      {...(asked ? { value: at, onValueChange: setAt } : {})}
      filter={(_, search, names) =>
        (names ?? []).join(" ").toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0
      }
      className="flex min-h-0 flex-col"
    >
      <CommandInput
        ref={field}
        value={words}
        onValueChange={onWords}
        placeholder={t.cell.find}
        aria-label={`${t.cell.find}: ${label}`}
        className="min-h-9 text-sm touch:min-h-tap touch:text-base"
      />
      <CommandList className="max-h-72 min-h-0 overscroll-contain p-1">
        <CommandEmpty className="py-4 text-sm">{empty}</CommandEmpty>
        {children}
      </CommandList>
    </Command>
  );
}

export function FinderItem({
  id,
  name,
  on,
  onChoose,
  children,
}: {
  id: string;
  /** What is searched for. */
  name: string;
  /** Whether it is chosen now, where that can be. */
  on?: boolean;
  onChoose: () => void;
  children?: ReactNode;
}) {
  return (
    <CommandItem
      value={id}
      keywords={[name]}
      aria-checked={on}
      onSelect={onChoose}
      className="min-h-8 px-2 py-1 text-sm"
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">{children ?? name}</span>
      {on ? <CheckIcon size={16} className="flex-none" /> : null}
    </CommandItem>
  );
}

/** Asks the server 200 ms after the last letter. Null while the first answer is on its way. */
export function useAsked<T>(words: string, ask: (words: string) => Promise<T[]>): T[] | null {
  const [found, setFound] = useState<T[] | null>(null);
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    let stale = false;
    const timer = setTimeout(
      () => void latest.current(words.trim()).then((list) => !stale && setFound(list)),
      words ? 200 : 0,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [words]);
  return found;
}

type ListProps = { column: Column; row: TableRow; start: string | null; onDone: () => void };

/** The list for a column whose values are chosen and not typed. */
export function ChooseList(props: ListProps) {
  switch (props.column.kind) {
    case "person":
      return <PersonList {...props} />;
    case "post":
      return <PostList {...props} />;
    case "rows":
      return <RowsList {...props} />;
    default:
      return <ChoiceList {...props} />;
  }
}

function useClear({ column, row, onDone }: ListProps) {
  const { set } = useTable();
  if (row.values[column.id] === undefined) return null;
  return (
    <FinderItem
      id="clear"
      name=""
      onChoose={() => {
        void set(row, { values: { [column.id]: null } });
        onDone();
      }}
    >
      <span className="text-text-2">{t.cell.clear}</span>
    </FinderItem>
  );
}

function ChoiceList(props: ListProps) {
  const { column, row, start, onDone } = props;
  const { table, set, change } = useTable();
  const [words, setWords] = useState(start ?? "");
  const [busy, setBusy] = useState(false);
  const several = column.kind === "choices";
  // The column can have got new choices since the list was opened.
  const choices = table.columns.find((c) => c.id === column.id)?.choices ?? [];
  const value = row.values[column.id];
  const held = value === undefined ? [] : ([value].flat() as string[]);
  const clear = useClear(props);
  const typed = words.trim().replace(/\s+/g, " ");
  const known = choices.some((c) => c.name.toLowerCase() === typed.toLowerCase());

  function choose(id: string) {
    if (!several) {
      if (!held.includes(id)) void set(row, { values: { [column.id]: id } });
      return onDone();
    }
    const next = held.includes(id) ? held.filter((h) => h !== id) : [...held, id];
    void set(row, { values: { [column.id]: next.length > 0 ? next : null } });
    setWords("");
  }
  async function make() {
    if (busy) return;
    setBusy(true);
    const done = await change({
      do: "change_column",
      column: column.id,
      choices: [...choices, { name: typed }],
    });
    setBusy(false);
    const made = done?.table.columns
      .find((c) => c.id === column.id)
      ?.choices?.find((c: Choice) => c.name.toLowerCase() === typed.toLowerCase());
    if (made) choose(made.id);
  }

  return (
    <Finder label={column.name} words={words} onWords={setWords} empty={t.choices.none}>
      {choices.map((c) => (
        <FinderItem key={c.id} id={c.id} name={c.name} on={held.includes(c.id)} onChoose={() => choose(c.id)}>
          <Badge tone={c.tone} className="max-w-full whitespace-normal">
            {c.name}
          </Badge>
        </FinderItem>
      ))}
      {typed && !known ? (
        <FinderItem id="make" name={typed} onChoose={() => void make()}>
          {t.choices.make(typed)}
        </FinderItem>
      ) : null}
      {typed ? null : clear}
    </Finder>
  );
}

function PersonList(props: ListProps) {
  const { column, row, start, onDone } = props;
  const { csrfToken, memberId } = useDocs();
  const { set, store } = useTable();
  const [words, setWords] = useState(start ?? "");
  const [team, setTeam] = useState<DocPerson[] | null>(null);
  const clear = useClear(props);
  useEffect(() => {
    let stale = false;
    void docPeopleOnce(csrfToken).then((list) => !stale && setTeam(list));
    return () => void (stale = true);
  }, [csrfToken]);
  // Whoever writes is the one who is chosen most often.
  const people = [...(team ?? [])].sort((a, b) => Number(b.id === memberId) - Number(a.id === memberId));
  return (
    <Finder
      label={column.name}
      words={words}
      onWords={setWords}
      empty={team === null ? docsText.mention.loading : t.cell.noPerson}
    >
      {people.map((p) => (
        <FinderItem
          key={p.id}
          id={p.id}
          name={p.name}
          on={row.values[column.id] === p.id}
          onChoose={() => {
            store.learn(p.id, p.name);
            void set(row, { values: { [column.id]: p.id } });
            onDone();
          }}
        />
      ))}
      {words.trim() ? null : clear}
    </Finder>
  );
}

function PostList(props: ListProps) {
  const { column, row, start, onDone } = props;
  const { set } = useTable();
  const [words, setWords] = useState(start ?? "");
  const clear = useClear(props);
  const found = useAsked<Found>(words, async (q) => {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`).catch(() => null);
    const list = res?.ok ? ((await res.json()) as { found: Found[] }).found : [];
    return list.filter((f) => f.kind !== "doc");
  });
  const empty =
    found === null ? docsText.mention.loading : words.trim() ? t.cell.noPost : docsText.pick.emptyPost;
  const first = found?.[0] ? `${found[0].kind}:${found[0].id}` : null;
  return (
    <Finder label={column.name} words={words} onWords={setWords} first={first} empty={empty}>
      {(found ?? []).map((f) => {
        const value = `${f.kind}:${f.id}`;
        return (
          <FinderItem
            key={value}
            id={value}
            name={f.title}
            on={row.values[column.id] === value}
            onChoose={() => {
              void set(row, { values: { [column.id]: value } });
              onDone();
            }}
          >
            <span className="grid">
              <span>{f.title || t.cell.post.untitled}</span>
              <span className="text-xs text-text-2">
                {f.kind === "blog" ? docsText.pick.blog : docsText.pick.social}
              </span>
            </span>
          </FinderItem>
        );
      })}
      {words.trim() ? null : clear}
    </Finder>
  );
}

function RowsList({ column, row, start }: ListProps) {
  const { csrfToken } = useDocs();
  const { set } = useTable();
  const [words, setWords] = useState(start ?? "");
  const linked = row.links[column.id]?.rows ?? [];
  const found = useAsked<{ id: string; title: string }>(words, async (q) => {
    const answer = await docCall<{ rows: { id: string; title: string }[] }>(
      `/${column.table}/table/rows?find=${encodeURIComponent(q)}`,
      csrfToken,
    );
    return answer.ok ? answer.data.rows : [];
  });
  const isLinked = (id: string) => linked.some((l) => l.id === id);
  // Without words those that are linked stand together at the top.
  const above = words.trim() ? [] : linked;
  const others = (found ?? []).filter((f) => words.trim() || !isLinked(f.id));
  const item = (r: { id: string; title: string }, on: boolean) => (
    <FinderItem
      key={r.id}
      id={r.id}
      name={r.title}
      on={on}
      onChoose={() => {
        void set(row, { links: { column: column.id, add: on ? [] : [r], remove: on ? [r.id] : [] } });
        setWords("");
      }}
    >
      {r.title || t.rows.untitled}
    </FinderItem>
  );
  return (
    <Finder
      label={column.name}
      words={words}
      onWords={setWords}
      first={(above[0] ?? others[0])?.id ?? null}
      empty={found === null ? docsText.mention.loading : t.cell.noRow}
    >
      {above.length > 0 ? (
        <CommandGroup heading={t.cell.linked}>{above.map((r) => item(r, true))}</CommandGroup>
      ) : null}
      {others.map((r) => item(r, isLinked(r.id)))}
    </Finder>
  );
}
