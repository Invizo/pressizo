"use client";

import type { DocPerson } from "@studio/core/docs/people";
import type { Column } from "@studio/core/docs/table/columns";
import type { TableRow } from "@studio/core/docs/table/rows";
import {
  Badge,
  Button,
  cn,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  useToast,
} from "@studio/ui";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { docPeopleOnce } from "../../../lib/docs-people";
import { byGroup, cellWords, personName } from "../../../lib/docs-table/look";
import { tablesText as t } from "../../../lib/tables-text";
import { useDocs } from "../docs-context";
import { AddRow } from "./add-row";
import { CellShow, Person } from "./cells";
import { RowTools } from "./row-tools";
import { Sideways } from "./sideways";
import { useTable } from "./table-use";

/** Rows as cards in columns. A card is moved by mouse, or with "Move to" in its menu by keyboard and on a phone. */
export function Board({ column, columns }: { column: Column; columns: Column[] }) {
  const { state, store, set, readOnly } = useTable();
  const { csrfToken } = useDocs();
  const { show } = useToast();
  const [team, setTeam] = useState<DocPerson[]>([]);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null | undefined>(undefined);
  const board = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (column.kind !== "person") return;
    let stale = false;
    void docPeopleOnce(csrfToken).then((list) => !stale && setTeam(list));
    return () => void (stale = true);
  }, [column.kind, csrfToken]);

  const counted = state.shown?.kind === "board" ? state.shown.groups : [];
  const groups = byGroup(state.rows, column, counted);
  const nobody = groups.get(null);
  const nameOf = (key: string | null) =>
    key === null
      ? t.rows.noValue(column.name)
      : column.kind === "person"
        ? personName(key, state.names)
        : (column.choices?.find((c) => c.id === key)?.name ?? "");
  const held = [...groups.keys()].filter((k): k is string => k !== null);
  const keys: (string | null)[] = [
    // Rows without a value come first: they are the ones somebody still has to look at.
    ...(nobody && nobody.total > 0 ? [null] : []),
    ...(column.kind === "person"
      ? held.sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
      : (column.choices ?? []).map((c) => c.id)),
  ];
  const places: { key: string | null; name: string }[] = [
    ...(column.kind === "person"
      ? team.map((p) => ({ key: p.id, name: p.name }))
      : (column.choices ?? []).map((c) => ({ key: c.id, name: c.name }))),
    { key: null, name: nameOf(null) },
  ];

  const move = async (row: TableRow, key: string | null, by: "mouse" | "menu") => {
    if ((row.values[column.id] ?? null) === key) return;
    if (key && column.kind === "person") store.learn(key, places.find((p) => p.key === key)!.name);
    const done = set(row, { values: { [column.id]: key } });
    if (by === "menu")
      // The card stands in another column now. Whoever moved it with the keyboard goes along with it.
      requestAnimationFrame(() =>
        board.current
          ?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row.id)}"] [data-row-menu]`)
          ?.focus(),
      );
    if (await done)
      show({
        title: t.rows.moved(row.title || t.rows.untitled, places.find((p) => p.key === key)!.name),
        tone: "success",
        group: "table",
      });
  };

  const others = columns.filter((c) => c.id !== column.id);
  if (keys.length === 0) return <Empty />;
  return (
    <Sideways boxRef={board} className="flex snap-x snap-proximity gap-3 pb-2 print:flex-wrap">
      {keys.map((key) => {
        const group = groups.get(key) ?? { rows: [], total: 0 };
        const name = nameOf(key);
        const choice = column.choices?.find((c) => c.id === key);
        const drop = dragged
          ? {
              onDragOver: (e: DragEvent) => {
                e.preventDefault();
                setOver(key);
              },
              onDragLeave: (e: DragEvent) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(undefined);
              },
              onDrop: (e: DragEvent) => {
                e.preventDefault();
                e.stopPropagation();
                const row = state.rows.find((r) => r.id === dragged);
                setDragged(null);
                setOver(undefined);
                if (row) void move(row, key, "mouse");
              },
            }
          : {};
        return (
          <section
            key={key ?? "none"}
            aria-label={name}
            data-group={key ?? ""}
            className={cn(
              "grid w-65 flex-none snap-start content-start gap-2 rounded-md bg-surface-2 p-2",
              over === key && "outline-2 -outline-offset-2 outline-text",
            )}
            {...drop}
          >
            <h3 className="flex min-h-7 items-center gap-2 px-1 font-sans text-sm font-medium">
              <span className="min-w-0">
                {choice ? (
                  <Badge tone={choice.tone} className="max-w-full">
                    <span className="truncate">{choice.name}</span>
                  </Badge>
                ) : key ? (
                  <Person id={key} />
                ) : (
                  name
                )}
              </span>
              <span className="text-xs font-normal tabular-nums text-text-2">{group.total}</span>
            </h3>
            {group.rows.length > 0 ? (
              <ul className="m-0 grid list-none gap-2 p-0">
                {group.rows.map((row) => (
                  <Card
                    key={row.id}
                    row={row}
                    columns={others}
                    dragged={dragged === row.id}
                    onDrag={readOnly || row.locked ? undefined : (on) => setDragged(on ? row.id : null)}
                    moves={
                      row.locked ? null : (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuSub label={t.rows.moveTo}>
                            {places.map((p) => (
                              <DropdownMenuItem
                                key={p.key ?? "none"}
                                disabled={p.key === key}
                                onSelect={() => void move(row, p.key, "menu")}
                              >
                                {p.name}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuSub>
                        </>
                      )
                    }
                  />
                ))}
              </ul>
            ) : null}
            {group.rows.length < group.total ? (
              <Button variant="plain" className="justify-self-start" onClick={() => void store.more(key)}>
                {t.rows.more(Math.min(50, group.total - group.rows.length))}
              </Button>
            ) : null}
            <AddRow
              label={t.rows.newIn(name)}
              values={key ? { [column.id]: key } : {}}
              className="justify-self-start"
            />
          </section>
        );
      })}
    </Sideways>
  );
}

/** Rows without a person make no column yet. */
function Empty() {
  return (
    <div className="grid justify-items-start gap-1">
      <p className="text-sm text-text-2">{t.rows.empty}</p>
      <AddRow label={t.rows.new} />
    </div>
  );
}

function Card({
  row,
  columns,
  dragged,
  onDrag,
  moves,
}: {
  row: TableRow;
  columns: Column[];
  dragged: boolean;
  onDrag?: (on: boolean) => void;
  moves: React.ReactNode;
}) {
  const { go, state, today } = useTable();
  const filled = columns.filter((c) => cellWords(c, row, state.names, today) !== "");
  return (
    <li
      data-row={row.id}
      draggable={onDrag !== undefined}
      className={cn(
        "group/row grid gap-1.5 rounded-md bg-surface px-2.5 py-2 text-sm shadow-card",
        onDrag && "cursor-grab",
        dragged && "opacity-50",
      )}
      onDragStart={(e) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", row.title);
        onDrag?.(true);
      }}
      onDragEnd={() => onDrag?.(false)}
    >
      <div className="flex items-start gap-1">
        <a
          href={`/docs/${row.id}`}
          draggable={false}
          className="min-w-0 flex-1 font-medium text-text no-underline [overflow-wrap:anywhere] hover:underline touch:flex touch:min-h-tap touch:items-center"
          onClick={(e) => {
            e.preventDefault();
            go(`/docs/${row.id}`, e.metaKey || e.ctrlKey);
          }}
        >
          {row.title || t.rows.untitled}
        </a>
        <RowTools row={row} reached moves={moves} beside="link" />
      </div>
      {state.apart.has(row.id) ? <p className="text-xs text-text-2">{t.rows.apart}</p> : null}
      {filled.length > 0 ? (
        <dl className="m-0 grid gap-1">
          {filled.map((c) => (
            <div key={c.id} className="flex min-w-0 items-center gap-1.5">
              {/* The name of a column is only in the way where the value says it itself. */}
              <dt className={c.kind === "tick" || c.kind === "number" ? "text-text-2" : "sr-only"}>
                {c.name}
              </dt>
              <dd className="m-0 min-w-0">
                <CellShow column={c} row={row} short />
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </li>
  );
}
