"use client";

import { DOC_LIMITS } from "@studio/core/docs/schema";
import type { CellValue } from "@studio/core/docs/table/columns";
import type { TableRow } from "@studio/core/docs/table/rows";
import { Button, Input, PlusIcon } from "@studio/ui";
import { useRef, useState } from "react";
import { tablesText as t } from "../../../lib/tables-text";
import { useTable } from "./table-use";

type Place = {
  /** What a screen reader hears, with the place the row goes to. */
  label: string;
  /** What the row has from the start because of the place it is added in. */
  values?: Record<string, CellValue>;
};

/**
 * Names of new rows, one after the other. The field is empty again at once, so nobody waits for the server, and a name
 * the server refused comes back into it.
 */
export function useNames(values: Record<string, CellValue> = {}, before = "") {
  const { add } = useTable();
  const [words, setWords] = useState(before);
  const last = useRef<Promise<unknown>>(Promise.resolve());
  const name = words.replace(/\s+/g, " ").trim();
  const send = async (): Promise<TableRow | null> => {
    setWords("");
    // In the order they were written.
    const made = last.current.then(() => add({ title: name, values }));
    last.current = made;
    const row = await made;
    if (!row) setWords((now) => now || name);
    return row;
  };
  return { words, setWords, name, send };
}

/** A field for the name of a new row. It stays after Enter, so several can be written one after the other. */
export function RowField({ label, values, onClose }: Place & { onClose: (byKey: boolean) => void }) {
  const { words, setWords, name, send } = useNames(values);
  return (
    <Input
      autoFocus
      value={words}
      maxLength={DOC_LIMITS.title}
      aria-label={`${label}, ${t.rows.nameField.toLowerCase()}`}
      placeholder={t.columns.name}
      onChange={(e) => setWords(e.target.value)}
      onBlur={async () => {
        if (!name || (await send())) onClose(false);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          if (name) void send();
          else onClose(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          onClose(true);
        }
      }}
    />
  );
}

/** A button that turns into that field. */
export function AddRow({ className, ...place }: Place & { className?: string }) {
  const { readOnly } = useTable();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (readOnly) return null;
  if (open)
    return (
      <RowField
        {...place}
        onClose={(byKey) => {
          setOpen(false);
          if (byKey) requestAnimationFrame(() => button.current?.focus());
        }}
      />
    );
  return (
    <Button
      ref={button}
      variant="plain"
      aria-label={place.label}
      className={className}
      onClick={() => setOpen(true)}
    >
      <PlusIcon size={16} />
      {t.rows.new}
    </Button>
  );
}
