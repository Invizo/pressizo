"use client";

import type { DocPerson } from "@studio/core/docs/people";
import { readValue, TABLE_LIMITS, type Column } from "@studio/core/docs/table/columns";
import {
  canSort,
  columnOf,
  COMPARISONS_OF,
  ME,
  needsValue,
  readFilter,
  TODAY,
  type Comparison,
  type Filter,
  type View,
} from "@studio/core/docs/table/views";
import {
  Button,
  CloseIcon,
  Input,
  PlusIcon,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SearchIcon,
  Select,
  Switch,
} from "@studio/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { docPeopleOnce } from "../../../lib/docs-people";
import { orderWords } from "../../../lib/docs-table/look";
import { tablesText as t } from "../../../lib/tables-text";
import { useDocs } from "../docs-context";
import { NAME } from "./grid";
import { useTable } from "./table-use";

/** Filter, order, columns and search of the open view. What is set here is the same for everybody, except the search. */

const TOOL = "text-text-2 hover:bg-hover hover:text-text hover:no-underline! px-2";

export function ViewTools({
  view,
  filterBy,
  onFilterBy,
}: {
  view: View;
  /** Opens the filters with one for this column. "" opens them as they are. */
  filterBy: string | null;
  onFilterBy: (column: string | null) => void;
}) {
  const { table, readOnly } = useTable();
  const numbered = view.filters.length;
  const sorted = view.sort ? columnOf(table.columns, view.sort.column) : undefined;
  return (
    <div className="flex flex-wrap items-center gap-x-1" data-print-hide="">
      {readOnly ? null : (
        <>
          <Popover open={filterBy !== null} onOpenChange={(open) => onFilterBy(open ? "" : null)}>
            <PopoverTrigger asChild>
              <Button variant="plain" className={TOOL} aria-label={t.filter.button(numbered)}>
                {t.filter.short}
                {numbered > 0 ? <Count n={numbered} /> : null}
              </Button>
            </PopoverTrigger>
            <Panel title={t.filter.title} about={t.filter.about} wide>
              <Filters view={view} start={filterBy ?? ""} />
            </Panel>
          </Popover>
          {view.kind === "calendar" ? null : (
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="plain" className={TOOL}>
                  {t.order.button}
                  {sorted ? <span className="sr-only">{`: ${sorted.name}`}</span> : null}
                  {sorted ? <Count n={1} /> : null}
                </Button>
              </PopoverTrigger>
              <Panel title={t.order.title} about={t.order.about}>
                <Order view={view} />
              </Panel>
            </Popover>
          )}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="plain" className={TOOL}>
                {t.shownColumns.button}
              </Button>
            </PopoverTrigger>
            <Panel title={t.shownColumns.title} about={t.shownColumns.about}>
              <Shown view={view} />
            </Panel>
          </Popover>
        </>
      )}
      <Search />
    </div>
  );
}

const Count = ({ n }: { n: number }) => (
  <span
    aria-hidden="true"
    className="grid h-5 min-w-5 place-items-center rounded-full bg-neutral-bg px-1 text-xs tabular-nums text-text"
  >
    {n}
  </span>
);

function Panel({
  title,
  about,
  wide = false,
  children,
}: {
  title: string;
  about: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <PopoverContent
      aria-label={title}
      align="end"
      className={wide ? "w-[min(27rem,calc(100vw-1.5rem))]" : "w-[min(19rem,calc(100vw-1.5rem))]"}
    >
      <div className="grid gap-3 overflow-y-auto p-3 text-sm">
        <div>
          <h3 className="font-sans text-sm font-strong">{title}</h3>
          <p className="text-xs text-text-2">{about}</p>
        </div>
        {children}
      </div>
    </PopoverContent>
  );
}

/* ---------- Filter ---------- */

type Draft = {
  key: number;
  column: string;
  how: Comparison;
  value?: Filter["value"];
  /** What was typed, also when it does not fit yet. */
  words: string;
};

const draftOf = (filter: Filter, key: number): Draft => ({
  key,
  ...filter,
  words: Array.isArray(filter.value) || filter.value === TODAY ? "" : String(filter.value ?? ""),
});

function Filters({ view, start }: { view: View; start: string }) {
  const { table, change } = useTable();
  const every = [NAME, ...table.columns];
  const next = useRef(0);
  const fresh = (column: Column): Draft => ({
    key: next.current++,
    column: column.id,
    how: COMPARISONS_OF[column.kind][0]!,
    words: "",
  });
  const [drafts, setDrafts] = useState<Draft[]>(() => {
    const there = view.filters.map((f) => draftOf(f, next.current++));
    const from = start ? columnOf(table.columns, start) : undefined;
    if (from) return [...there, fresh(from)];
    return there;
  });
  const list = useRef<HTMLUListElement>(null);
  const sent = useRef(JSON.stringify(view.filters));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A filter counts from the moment it says enough. One that is only half set changes nothing.
  const save = (all: Draft[]) => {
    const filters = all
      .map(({ column, how, value }) => readFilter(table.columns, { column, how, value }))
      .filter((f): f is Filter => f !== null);
    const now = JSON.stringify(filters);
    if (now === sent.current) return;
    sent.current = now;
    void change({ do: "change_view", view: view.id, filters });
  };
  const latest = useRef({ drafts, save });
  latest.current = { drafts, save };
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      latest.current.save(latest.current.drafts);
    },
    [],
  );
  const set = (all: Draft[], typed = false) => {
    setDrafts(all);
    if (timer.current) clearTimeout(timer.current);
    if (typed) timer.current = setTimeout(() => latest.current.save(all), 500);
    else save(all);
  };
  const patch = (key: number, part: Partial<Draft>, typed = false) =>
    set(
      drafts.map((d) => (d.key === key ? { ...d, ...part } : d)),
      typed,
    );
  // Where the last one was added, its fields are the next thing to use.
  useEffect(() => {
    if (start) list.current?.querySelector<HTMLElement>("li:last-child [data-filter-value]")?.focus();
  }, []);

  return (
    <>
      {drafts.length === 0 ? <p className="text-text-2">{t.filter.none}</p> : null}
      <ul ref={list} className="m-0 grid list-none gap-3 p-0 empty:hidden">
        {drafts.map((draft) => {
          const column = columnOf(table.columns, draft.column);
          if (!column) return null;
          const hows = COMPARISONS_OF[column.kind];
          return (
            <li key={draft.key} className="grid gap-1.5 rounded-md bg-surface-2 p-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Select
                  aria-label={t.filter.column}
                  className="min-w-28 flex-1"
                  value={draft.column}
                  onValueChange={(id) => {
                    const other = every.find((c) => c.id === id)!;
                    patch(draft.key, { ...fresh(other), key: draft.key, value: undefined });
                  }}
                  options={every.map((c) => ({ value: c.id, label: c.name }))}
                />
                <Select
                  aria-label={t.filter.how}
                  className="min-w-28 flex-1"
                  value={draft.how}
                  onValueChange={(how) => patch(draft.key, { how: how as Comparison })}
                  options={hows.map((how) => ({ value: how, label: t.filter.hows[how] }))}
                />
                <Button
                  variant="plain"
                  size="icon"
                  className="flex-none text-text-2 hover:text-text"
                  aria-label={t.filter.remove(column.name)}
                  onClick={() => set(drafts.filter((d) => d.key !== draft.key))}
                >
                  <CloseIcon size={16} />
                </Button>
              </div>
              {needsValue(draft.how) ? <FilterValue column={column} draft={draft} patch={patch} /> : null}
            </li>
          );
        })}
      </ul>
      <Button
        variant="plain"
        className="justify-self-start"
        disabled={drafts.length >= TABLE_LIMITS.filters}
        onClick={() => setDrafts([...drafts, fresh(every[1] ?? NAME)])}
      >
        <PlusIcon size={16} />
        {t.filter.add}
      </Button>
    </>
  );
}

function FilterValue({
  column,
  draft,
  patch,
}: {
  column: Column;
  draft: Draft;
  patch: (key: number, part: Partial<Draft>, typed?: boolean) => void;
}) {
  const label = `${t.filter.value}, ${column.name}`;
  if (column.kind === "date") {
    const exact = draft.value !== TODAY;
    return (
      <div className="flex flex-wrap gap-1.5">
        <Select
          aria-label={label}
          className="min-w-28 flex-1"
          value={exact ? "day" : TODAY}
          onValueChange={(what) =>
            patch(draft.key, { value: what === TODAY ? TODAY : draft.words || undefined })
          }
          options={[
            { value: "day", label: t.filter.day },
            { value: TODAY, label: t.filter.today },
          ]}
        />
        {exact ? (
          <Input
            type="date"
            data-filter-value=""
            aria-label={t.filter.day}
            className="min-w-28 flex-1"
            value={draft.words}
            onChange={(e) =>
              patch(draft.key, { words: e.target.value, value: e.target.value || undefined }, true)
            }
          />
        ) : null}
      </div>
    );
  }
  if (column.kind === "choice" || column.kind === "choices" || column.kind === "person")
    return <FilterList column={column} draft={draft} label={label} patch={patch} />;
  const read = draft.words.trim() ? readValue(column.kind === "link" ? NAME : column, draft.words) : null;
  const problem = read && !read.ok ? read.message : "";
  return (
    <div className="grid gap-1">
      <Input
        data-filter-value=""
        aria-label={label}
        aria-invalid={problem ? true : undefined}
        inputMode={column.kind === "number" ? "decimal" : undefined}
        value={draft.words}
        onChange={(e) =>
          patch(draft.key, { words: e.target.value, value: e.target.value.trim() || undefined }, true)
        }
      />
      {problem ? (
        <p role="alert" className="text-xs font-medium text-crit">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/** Choices or people, any number of them. */
function FilterList({
  column,
  draft,
  label,
  patch,
}: {
  column: Column;
  draft: Draft;
  label: string;
  patch: (key: number, part: Partial<Draft>) => void;
}) {
  const { csrfToken } = useDocs();
  const [team, setTeam] = useState<DocPerson[]>([]);
  useEffect(() => {
    if (column.kind !== "person") return;
    let stale = false;
    void docPeopleOnce(csrfToken).then((list) => !stale && setTeam(list));
    return () => void (stale = true);
  }, [column.kind, csrfToken]);
  const options =
    column.kind === "person" ? [{ id: ME, name: t.filter.me }, ...team] : (column.choices ?? []);
  const held = Array.isArray(draft.value) ? draft.value : [];
  return (
    <fieldset className="m-0 grid max-h-44 min-w-0 gap-0.5 overflow-y-auto border-0 p-0">
      <legend className="sr-only">{label}</legend>
      {options.length === 0 ? <p className="px-1 text-text-2">{t.choices.none}</p> : null}
      {options.map((one, n) => (
        <label
          key={one.id}
          className="flex min-h-7 cursor-pointer items-center gap-2 rounded-md px-1.5 hover:bg-hover touch:min-h-tap"
        >
          <input
            type="checkbox"
            {...(n === 0 ? { "data-filter-value": "" } : {})}
            className="size-4 flex-none accent-primary"
            checked={held.includes(one.id)}
            onChange={(e) => {
              const value = e.target.checked ? [...held, one.id] : held.filter((h) => h !== one.id);
              patch(draft.key, { value: value.length > 0 ? value : undefined });
            }}
          />
          <span className="min-w-0 [overflow-wrap:anywhere]">{one.name}</span>
        </label>
      ))}
    </fieldset>
  );
}

/* ---------- Order, columns, search ---------- */

const NONE = "none";

function Order({ view }: { view: View }) {
  const { table, change } = useTable();
  const by = view.sort ? columnOf(table.columns, view.sort.column) : undefined;
  const set = (sort: View["sort"]) => void change({ do: "change_view", view: view.id, sort });
  const words = by ? orderWords(by.kind) : null;
  return (
    <div className="grid gap-2">
      <Select
        aria-label={t.order.by}
        value={by?.id ?? NONE}
        onValueChange={(id) => set(id === NONE ? null : { column: id, down: view.sort?.down ?? false })}
        options={[
          { value: NONE, label: t.order.none },
          ...[NAME, ...table.columns]
            .filter((c) => canSort(c.kind))
            .map((c) => ({ value: c.id, label: c.name })),
        ]}
      />
      {by && words ? (
        <Select
          aria-label={t.order.direction}
          value={view.sort!.down ? "down" : "up"}
          onValueChange={(way) => set({ column: by.id, down: way === "down" })}
          options={[
            { value: "up", label: words.up },
            { value: "down", label: words.down },
          ]}
        />
      ) : null}
    </div>
  );
}

function Shown({ view }: { view: View }) {
  const { table, change } = useTable();
  if (table.columns.length === 0) return <p className="text-text-2">{t.shownColumns.none}</p>;
  return (
    <ul className="m-0 grid list-none gap-0.5 p-0">
      {table.columns.map((c) => {
        const on = !view.hidden.includes(c.id);
        return (
          <li key={c.id}>
            <label className="flex min-h-8 cursor-pointer items-center justify-between gap-3 touch:min-h-tap">
              <span className="min-w-0 [overflow-wrap:anywhere]">{c.name}</span>
              <Switch
                checked={on}
                onChange={() =>
                  void change({
                    do: "change_view",
                    view: view.id,
                    hidden: on ? [...view.hidden, c.id] : view.hidden.filter((h) => h !== c.id),
                  })
                }
              />
            </label>
          </li>
        );
      })}
    </ul>
  );
}

function Search() {
  const { store, state } = useTable();
  const [open, setOpen] = useState(state.search !== "");
  const [words, setWords] = useState(state.search);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const look = (next: string, wait = 250) => {
    setWords(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => store.find(next.trim()), wait);
  };
  const close = () => {
    look("", 0);
    setOpen(false);
    requestAnimationFrame(() => button.current?.focus());
  };
  if (!open)
    return (
      <Button
        ref={button}
        variant="plain"
        size="icon"
        className={TOOL}
        aria-label={t.find.button}
        title={t.find.button}
        onClick={() => setOpen(true)}
      >
        <SearchIcon size={16} />
      </Button>
    );
  return (
    <span className="flex items-center gap-0.5">
      <Input
        type="search"
        autoFocus
        aria-label={t.find.field}
        placeholder={t.find.field}
        value={words}
        className="w-44 [&::-webkit-search-cancel-button]:hidden"
        onChange={(e) => look(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          close();
        }}
      />
      <Button variant="plain" size="icon" className={TOOL} aria-label={t.find.close} onClick={close}>
        <CloseIcon size={16} />
      </Button>
    </span>
  );
}
