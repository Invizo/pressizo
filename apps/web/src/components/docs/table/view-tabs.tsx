"use client";

import type { Column } from "@studio/core/docs/table/columns";
import { canGroup, VIEW_KINDS, type View, type ViewKind } from "@studio/core/docs/table/views";
import {
  Button,
  ChevronDownIcon,
  cn,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuTrigger,
  Field,
  Input,
  PlusIcon,
  useToast,
} from "@studio/ui";
import { useEffect, useId, useRef, useState } from "react";
import { docsText } from "../../../lib/docs-text";
import { tablesText as t } from "../../../lib/tables-text";
import { InCalendarItem } from "./in-calendar";
import { useTable } from "./table-use";

/** Columns a board or a calendar can be made of. */
export const columnsFor = (kind: ViewKind, columns: readonly Column[]): Column[] =>
  kind === "board"
    ? columns.filter((c) => canGroup(c.kind))
    : kind === "calendar"
      ? columns.filter((c) => c.kind === "date")
      : [];

/** The views of a table, the one that is open, and what can be done with it. */
export function ViewTabs({ first, onFirst }: { first?: string | null; onFirst?: (view: string) => void }) {
  const { table, state, store, readOnly, change } = useTable();
  const { show } = useToast();
  const [renaming, setRenaming] = useState<View | null>(null);
  const [needed, setNeeded] = useState<"board" | "calendar" | null>(null);
  const bar = useRef<HTMLUListElement>(null);

  // On a phone the open view can be outside of what is seen of the row.
  useEffect(() => {
    const open = bar.current?.querySelector("[aria-current]")?.closest("li");
    if (!bar.current || !open) return;
    const [from, to] = [open.offsetLeft, open.offsetLeft + open.offsetWidth];
    if (from < bar.current.scrollLeft || to > bar.current.scrollLeft + bar.current.clientWidth)
      bar.current.scrollLeft = from;
  }, [state.view, table.views.length]);

  async function add(kind: ViewKind) {
    const done = await store.change({ do: "add_view", kind });
    if (done.ok) return;
    if (done.code === "column_needed" && (kind === "board" || kind === "calendar")) setNeeded(kind);
    else show({ title: done.message, tone: "error", group: "table" });
  }
  async function remove(view: View) {
    const next = table.views[table.views.indexOf(view) + 1]?.id ?? null;
    if (!(await change({ do: "delete_view", view: view.id }))) return;
    show({
      title: t.views.deleted(view.name),
      tone: "success",
      group: "table",
      action: {
        label: t.columns.undo,
        altText: t.columns.undo,
        onSelect: () =>
          void (async () => {
            const { kind, name, hidden, filters, sort, group, date } = view;
            const column = group ?? date ?? undefined;
            const made = (await change({ do: "add_view", kind, name, column }))?.made;
            if (!made) return;
            await change({ do: "change_view", view: made, hidden, filters, sort });
            if (next) await change({ do: "move_view", view: made, before: next });
          })(),
      },
    });
  }

  return (
    <nav aria-label={t.views.label} className="flex min-w-0 items-center gap-1" data-print-hide="">
      <ul
        ref={bar}
        className="relative m-0 flex min-w-0 list-none gap-1 overflow-x-auto p-0.5 [scrollbar-width:none]"
      >
        {table.views.map((view, at) => {
          const open = view.id === state.view;
          return (
            <li key={view.id} className={cn("flex flex-none rounded-md", open && "bg-pressed")}>
              <button
                type="button"
                aria-current={open ? "true" : undefined}
                className={cn(
                  "min-h-7 max-w-56 truncate rounded-md px-3 py-1 text-sm font-medium touch:min-h-tap",
                  open ? "text-text" : "text-text-2 hover:bg-hover hover:text-text",
                  open && !readOnly && "pr-1",
                )}
                onClick={() => store.show(view.id)}
              >
                {view.name}
              </button>
              {open && !readOnly ? (
                <ViewMenu
                  view={view}
                  at={at}
                  onRename={() => setRenaming(view)}
                  onDelete={() => void remove(view)}
                  onFirst={onFirst && first !== view.id ? () => onFirst(view.id) : undefined}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      {readOnly ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="plain"
              size="icon"
              aria-label={t.views.add}
              title={t.views.add}
              className="flex-none text-text-2 hover:bg-hover hover:text-text"
            >
              <PlusIcon size={16} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {VIEW_KINDS.map((kind) => (
              <DropdownMenuItem key={kind} onSelect={() => void add(kind)}>
                {t.viewKinds[kind]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <RenameView view={renaming} onClose={() => setRenaming(null)} />
      <Dialog open={needed !== null} onOpenChange={(o) => !o && setNeeded(null)}>
        {needed ? (
          <DialogContent title={t.views.neededTitle[needed]} description={t.views.needed[needed]}>
            <div className="flex flex-wrap gap-2">
              {(needed === "board" ? (["choice", "person"] as const) : (["date"] as const)).map((make) => (
                <Button
                  key={make}
                  onClick={async () => {
                    if (await change({ do: "add_view", kind: needed, make })) setNeeded(null);
                  }}
                >
                  {t.views.make[make]}
                </Button>
              ))}
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </nav>
  );
}

function ViewMenu({
  view,
  at,
  onRename,
  onDelete,
  onFirst,
}: {
  view: View;
  at: number;
  onRename: () => void;
  onDelete: () => void;
  onFirst?: () => void;
}) {
  const { table, change } = useTable();
  const { views } = table;
  const from = columnsFor(view.kind, table.columns);
  const date = view.kind === "calendar" ? from.find((c) => c.id === view.date) : undefined;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t.views.menu(view.name)}
          className="grid w-7 place-items-center rounded-md text-text-2 hover:text-text touch:w-tap"
        >
          <ChevronDownIcon size={14} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={onRename}>{t.views.rename}</DropdownMenuItem>
        {from.length > 0 ? (
          <DropdownMenuSub label={view.kind === "board" ? t.views.boardBy : t.views.calendarBy}>
            <DropdownMenuRadioGroup
              value={view.group ?? view.date ?? ""}
              onValueChange={(column) => void change({ do: "change_view", view: view.id, column })}
            >
              {from.map((c) => (
                <DropdownMenuRadioItem key={c.id} value={c.id}>
                  {c.name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSub>
        ) : null}
        {date ? <InCalendarItem column={date} /> : null}
        {onFirst ? <DropdownMenuItem onSelect={onFirst}>{t.views.first}</DropdownMenuItem> : null}
        {views.length > 1 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={at === 0}
              onSelect={() => void change({ do: "move_view", view: view.id, before: views[at - 1]!.id })}
            >
              {t.views.left}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={at === views.length - 1}
              onSelect={() =>
                void change({ do: "move_view", view: view.id, before: views[at + 2]?.id ?? null })
              }
            >
              {t.views.right}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-crit" onSelect={onDelete}>
              {t.views.delete}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RenameView({ view, onClose }: { view: View | null; onClose: () => void }) {
  const { store } = useTable();
  const [name, setName] = useState("");
  const [problem, setProblem] = useState("");
  const id = useId();
  useEffect(() => {
    setName(view?.name ?? "");
    setProblem("");
  }, [view?.id]);
  async function save() {
    if (!view) return;
    const done = await store.change({ do: "change_view", view: view.id, name });
    if (done.ok) onClose();
    else setProblem(done.message);
  }
  return (
    <Dialog open={view !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t.views.renameTitle}
        footer={
          <>
            <Button onClick={onClose}>{docsText.cancel}</Button>
            <Button variant="primary" onClick={() => void save()}>
              {t.views.save}
            </Button>
          </>
        }
      >
        <Field id={id} label={t.views.name} error={problem || undefined}>
          <Input
            data-first=""
            value={name}
            maxLength={80}
            onChange={(e) => {
              setName(e.target.value);
              setProblem("");
            }}
            onKeyDown={(e) => e.key === "Enter" && void save()}
          />
        </Field>
      </DialogContent>
    </Dialog>
  );
}

/** A board or a calendar whose column was deleted or became another kind. */
export function ColumnNeeded({ view }: { view: View }) {
  const { table, change, readOnly } = useTable();
  const kind = view.kind === "calendar" ? "calendar" : "board";
  const use = (column: string) => void change({ do: "change_view", view: view.id, column });
  return (
    <div className="grid justify-items-start gap-3 rounded-md bg-surface-2 p-4 text-sm">
      <p className="max-w-[60ch]">{t.views.neededGone[kind]}</p>
      {readOnly ? null : (
        <div className="flex flex-wrap gap-2">
          {columnsFor(kind, table.columns).map((c) => (
            <Button key={c.id} onClick={() => use(c.id)}>
              {t.views.use(c.name)}
            </Button>
          ))}
          {(kind === "board" ? (["choice", "person"] as const) : (["date"] as const)).map((make) => (
            <Button
              key={make}
              onClick={async () => {
                const made = (await change({ do: "add_column", kind: make }))?.made;
                if (made) use(made);
              }}
            >
              {t.views.make[make]}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
