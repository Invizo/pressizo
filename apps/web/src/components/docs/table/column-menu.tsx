"use client";

import {
  canTurn,
  CHOICE_TONES,
  COLUMN_KINDS,
  NAME_COLUMN,
  newColumnId,
  TABLE_LIMITS,
  TURNS_INTO,
  type Choice,
  type Column,
  type ColumnKind,
} from "@studio/core/docs/table/columns";
import { canSort, type Sort } from "@studio/core/docs/table/views";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  Button,
  CloseIcon,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuTrigger,
  Input,
  PlusIcon,
  Select,
  useToast,
} from "@studio/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { orderWords } from "../../../lib/docs-table/look";
import { docsText } from "../../../lib/docs-text";
import { tablesText as t } from "../../../lib/tables-text";
import { InCalendarItem } from "./in-calendar";
import { PickTable } from "./pick-table";
import { useTable } from "./table-use";

/** The head of a column: its name, and everything that can be done with it. */
export function ColumnMenu({
  column,
  sort,
  onRename,
  onFilter,
  onTurned,
  children,
}: {
  column: Column;
  sort: Sort | null;
  onRename: () => void;
  onFilter: () => void;
  /** A column with another number stands in its place now. */
  onTurned: (id: string) => void;
  children: ReactNode;
}) {
  const { table, state, readOnly, change, removeColumn } = useTable();
  const [choices, setChoices] = useState(false);
  const [turning, setTurning] = useState<Turning | null>(null);
  const turn = useTurn(column, setTurning, onTurned);
  const isName = column.id === NAME_COLUMN;
  const head = "flex min-h-8 w-full items-center gap-1 px-2.5 py-1 text-left touch:min-h-tap";
  if (readOnly) return <span className={head}>{children}</span>;

  const c = t.columns;
  const view = state.shownView!;
  const words = orderWords(column.kind);
  const at = table.columns.findIndex((x) => x.id === column.id);
  const own = sort?.column === column.id ? sort : null;
  const order = (next: Sort | null) => void change({ do: "change_view", view, sort: next });
  const hidden = table.views.find((v) => v.id === view)?.hidden ?? [];
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={c.menu(column.name)}
            className={`${head} hover:bg-hover hover:text-text focus-visible:-outline-offset-2 data-[state=open]:bg-hover`}
          >
            {children}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {isName ? null : (
            <>
              <DropdownMenuItem onSelect={onRename}>{c.rename}</DropdownMenuItem>
              {column.choices ? (
                <DropdownMenuItem onSelect={() => setChoices(true)}>{c.choices}</DropdownMenuItem>
              ) : null}
              {TURNS_INTO.some((kind) => canTurn(column.kind, kind)) ? (
                <DropdownMenuSub label={c.turn}>
                  {TURNS_INTO.filter((kind) => canTurn(column.kind, kind)).map((kind) => (
                    <DropdownMenuItem key={kind} onSelect={() => void turn(kind)}>
                      {t.kinds[kind]}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSub>
              ) : null}
              <DropdownMenuSeparator />
            </>
          )}
          {canSort(column.kind) ? (
            <>
              <DropdownMenuItem
                disabled={own?.down === false}
                onSelect={() => order({ column: column.id, down: false })}
              >
                {words.up}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={own?.down === true}
                onSelect={() => order({ column: column.id, down: true })}
              >
                {words.down}
              </DropdownMenuItem>
              {own ? <DropdownMenuItem onSelect={() => order(null)}>{c.noOrder}</DropdownMenuItem> : null}
            </>
          ) : null}
          <DropdownMenuItem onSelect={onFilter}>{c.filter}</DropdownMenuItem>
          {column.kind === "date" ? <InCalendarItem column={column} /> : null}
          {isName ? null : (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={at === 0}
                onSelect={() =>
                  void change({ do: "move_column", column: column.id, before: table.columns[at - 1]!.id })
                }
              >
                {c.left}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={at === table.columns.length - 1}
                onSelect={() =>
                  void change({
                    do: "move_column",
                    column: column.id,
                    before: table.columns[at + 2]?.id ?? null,
                  })
                }
              >
                {c.right}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => void change({ do: "change_view", view, hidden: [...hidden, column.id] })}
              >
                {c.hide}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-crit" onSelect={() => void removeColumn(column)}>
                {c.delete}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ChoicesDialog column={choices ? column : null} onClose={() => setChoices(false)} />
      <TurnDialog column={column} turning={turning} onClose={() => setTurning(null)} />
    </>
  );
}

/** The name of a column, written where it stands. */
export function ColumnName({
  column,
  onDone,
}: {
  column: Column;
  /** True: a key ended it, so the keyboard goes on from here. */
  onDone: (byKey: boolean) => void;
}) {
  const { change } = useTable();
  const [name, setName] = useState(column.name);
  const field = useRef<HTMLInputElement>(null);
  const left = useRef(false);
  useEffect(() => {
    // After the menu that opened this has given the focus back.
    const frame = requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const leave = async (keep: boolean, byKey: boolean) => {
    if (left.current) return;
    left.current = true;
    const next = name.trim();
    if (keep && next && next !== column.name)
      await change({ do: "change_column", column: column.id, name: next });
    onDone(byKey);
  };
  return (
    <input
      ref={field}
      value={name}
      maxLength={TABLE_LIMITS.name}
      aria-label={t.columns.nameField}
      className="min-h-8 w-full bg-surface px-2.5 py-1 font-medium text-text touch:min-h-tap touch:text-base"
      onChange={(e) => setName(e.target.value)}
      onBlur={() => void leave(true, false)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") void leave(true, true);
        else if (e.key === "Escape") void leave(false, true);
      }}
    />
  );
}

/** The plus after the last column. A new column asks for its name where it stands. */
export function AddColumn({
  onMade,
  children,
}: {
  onMade: (id: string) => void;
  /** Another button than the plus in the head of a table. */
  children?: ReactNode;
}) {
  const { change, table } = useTable();
  const [other, setOther] = useState(false);
  async function add(kind: ColumnKind, from?: string) {
    const done = await change({ do: "add_column", kind, ...(from ? { table: from } : {}) });
    if (done?.made) onMade(done.made);
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {children ?? (
            <button
              type="button"
              aria-label={t.columns.add}
              title={t.columns.add}
              className="grid size-8 place-items-center text-text-2 hover:bg-hover hover:text-text focus-visible:-outline-offset-2 touch:size-tap"
            >
              <PlusIcon size={16} />
            </button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          // The field for the name takes the focus.
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {COLUMN_KINDS.map((kind) => (
            <DropdownMenuItem key={kind} onSelect={() => (kind === "rows" ? setOther(true) : void add(kind))}>
              {t.kinds[kind]}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <PickTable
        open={other}
        title={t.columns.other}
        about={t.columns.otherAbout}
        but={table.id}
        onClose={() => setOther(false)}
        onChoose={(id) => void add("rows", id)}
      />
    </>
  );
}

/* ---------- Another kind ---------- */

type Turning = { kind: ColumnKind; held: number; lost: number; views: string[]; run: () => Promise<void> };

/** Asks first how many values would be lost, and says so before anything changes. */
function useTurn(column: Column, ask: (turning: Turning) => void, onTurned: (id: string) => void) {
  const { store, change, undoColumn } = useTable();
  const { show } = useToast();
  return async (kind: ColumnKind) => {
    const one = { do: "turn_column", column: column.id, kind } as const;
    const run = async () => {
      const done = await change(one);
      if (!done) return;
      onTurned(done.made!);
      show({
        title: t.columns.turned(column.name, t.kinds[kind].toLowerCase()),
        tone: "success",
        group: "table",
        action: {
          label: t.columns.undo,
          altText: t.columns.undoAlt,
          onSelect: () => void undoColumn(column, done.undo!),
        },
      });
    };
    const trial = await store.trial(one);
    if (!trial.ok) return show({ title: trial.message, tone: "error", group: "table" });
    const { held = 0, lost = 0, views = [] } = trial.data;
    if (held === 0 && views.length === 0) return run();
    ask({ kind, held, lost, views, run });
  };
}

function TurnDialog({
  column,
  turning,
  onClose,
}: {
  column: Column;
  turning: Turning | null;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const kept = useRef(turning);
  if (turning) kept.current = turning;
  const it = turning ?? kept.current;
  if (!it) return null;
  const c = t.columns;
  return (
    <Dialog open={turning !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={c.turnTitle(column.name, t.kinds[it.kind])}
        footer={
          <>
            <Button onClick={onClose}>{docsText.cancel}</Button>
            <Button
              variant="primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await it.run();
                setBusy(false);
                onClose();
              }}
            >
              {c.turnDo}
            </Button>
          </>
        }
      >
        {it.held > 0 ? <p>{it.lost > 0 ? c.turnLost(it.lost, it.held) : c.turnFits(it.held)}</p> : null}
        {it.views.length > 0 ? <p>{c.turnViews(it.views)}</p> : null}
      </DialogContent>
    </Dialog>
  );
}

/* ---------- Choices ---------- */

type Draft = { key: string; id?: string; name: string; tone: Choice["tone"] };

/** Names, colours and order of the choices. Nothing changes until they are saved. */
export function ChoicesDialog({ column, onClose }: { column: Column | null; onClose: () => void }) {
  const { store } = useTable();
  const [list, setList] = useState<Draft[]>([]);
  const [lost, setLost] = useState(0);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const fields = useRef<HTMLUListElement>(null);
  const c = t.choices;
  useEffect(() => {
    if (!column) return;
    setList((column.choices ?? []).map((one) => ({ ...one, key: one.id })));
    setLost(0);
    setProblem("");
    // The dialog keeps what it was opened with, also when somebody else changes the column meanwhile.
  }, [column?.id]);

  const patch = (key: string, change: Partial<Draft>) => {
    setList((now) => now.map((one) => (one.key === key ? { ...one, ...change } : one)));
    setProblem("");
  };
  const place = (n: number, by: 1 | -1) =>
    setList((now) => {
      const next = [...now];
      const [one] = next.splice(n, 1);
      next.splice(n + by, 0, one!);
      return next;
    });
  function add() {
    setList((now) => [
      ...now,
      { key: newColumnId(), name: "", tone: CHOICE_TONES[now.length % CHOICE_TONES.length]! },
    ]);
    requestAnimationFrame(() =>
      fields.current?.querySelector<HTMLInputElement>("li:last-child input")?.focus(),
    );
  }
  async function save() {
    if (!column || busy) return;
    const choices = list
      .filter((one) => one.id || one.name.trim())
      .map(({ id, name, tone }) => ({ id, name, tone }));
    const change = { do: "change_column", column: column.id, choices } as const;
    setBusy(true);
    const trial = lost > 0 ? null : await store.trial(change);
    if (trial?.ok && trial.data.lost) setLost(trial.data.lost);
    else if (trial && !trial.ok) setProblem(trial.message);
    else {
      const done = await store.change(change);
      if (done.ok) onClose();
      else setProblem(done.message);
    }
    setBusy(false);
  }
  if (!column) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={c.title(column.name)}
        description={c.about}
        size="wide"
        footer={
          <>
            <Button onClick={onClose}>{docsText.cancel}</Button>
            {/* Not switched off meanwhile: it would lose the focus, and it may have to be pressed again. */}
            <Button variant="primary" onClick={() => void save()}>
              {lost > 0 ? c.saveAnyway : c.save}
            </Button>
          </>
        }
      >
        <ul ref={fields} className="m-0 grid list-none gap-2 p-0.5">
          {list.map((one, n) => {
            const name = one.name || c.field(n + 1);
            const icon = "flex-none text-text-2 hover:text-text";
            return (
              <li key={one.key} className="flex flex-wrap items-center gap-1">
                <Input
                  {...(n === 0 ? { "data-first": "" } : {})}
                  value={one.name}
                  maxLength={TABLE_LIMITS.name}
                  aria-label={c.field(n + 1)}
                  className="min-w-32 flex-1"
                  onChange={(e) => patch(one.key, { name: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    if (n === list.length - 1 && one.name.trim()) add();
                  }}
                />
                <span className="w-28">
                  <Select
                    aria-label={c.tone(name)}
                    value={one.tone}
                    onValueChange={(tone) => patch(one.key, { tone: tone as Choice["tone"] })}
                    options={CHOICE_TONES.map((tone) => ({ value: tone, label: c.tones[tone] }))}
                  />
                </span>
                <Button
                  variant="plain"
                  size="icon"
                  className={icon}
                  aria-label={c.up(name)}
                  disabled={n === 0}
                  onClick={() => place(n, -1)}
                >
                  <ArrowUpIcon size={16} />
                </Button>
                <Button
                  variant="plain"
                  size="icon"
                  className={icon}
                  aria-label={c.down(name)}
                  disabled={n === list.length - 1}
                  onClick={() => place(n, 1)}
                >
                  <ArrowDownIcon size={16} />
                </Button>
                <Button
                  variant="plain"
                  size="icon"
                  className={icon}
                  aria-label={c.remove(name)}
                  onClick={() => {
                    setList((now) => now.filter((x) => x.key !== one.key));
                    setLost(0);
                  }}
                >
                  <CloseIcon size={16} />
                </Button>
              </li>
            );
          })}
        </ul>
        <Button
          variant="plain"
          className="justify-self-start"
          disabled={list.length >= TABLE_LIMITS.choices}
          onClick={add}
        >
          <PlusIcon size={16} />
          {c.add}
        </Button>
        {lost > 0 ? <p role="alert">{c.lost(lost)}</p> : null}
        {problem ? (
          <p role="alert" className="text-sm font-medium text-crit">
            {problem}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
