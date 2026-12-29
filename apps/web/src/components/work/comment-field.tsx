"use client";

import type { TaskPerson } from "@studio/core/work/people";
import { Button, cn, Textarea } from "@studio/ui";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { workText } from "../../lib/work-text";

const t = workText.panel;
const SHOWN = 6;
/** What was written and not sent. It is there again when the task is opened once more. */
const kept = new Map<string, string>();

/** A comment, in which "@" offers the people who can read it. */
export function CommentField({
  taskId,
  people,
  onSend,
}: {
  taskId: string;
  people: TaskPerson[];
  onSend: (text: string) => Promise<boolean>;
}) {
  const id = useId();
  const [text, setText] = useState(() => kept.get(taskId) ?? "");
  const [busy, setBusy] = useState(false);
  /** The words behind an "@" at the cursor, or null. */
  const [asked, setAsked] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => void kept.set(taskId, text), [taskId, text]);

  const found =
    asked === null
      ? []
      : people
          .filter((p) =>
            p.name
              .toLowerCase()
              .split(" ")
              .some((_, i, words) => words.slice(i).join(" ").startsWith(asked.toLowerCase())),
          )
          .slice(0, SHOWN);
  const chosen = Math.min(at, found.length - 1);

  /** An "@" counts at the start of a word, and as long as what follows can be a name. */
  const look = (el: HTMLTextAreaElement) => {
    const before = el.value.slice(0, el.selectionStart);
    const open = /(?:^|\s)@([\p{L}\p{N}._@-]*(?: [\p{L}\p{N}.-]*)?)$/u.exec(before);
    setAsked(open ? open[1]! : null);
    setAt(0);
  };
  const choose = (person: TaskPerson) => {
    const el = field.current!;
    const end = el.selectionStart;
    const start = end - (asked ?? "").length;
    const next = `${text.slice(0, start)}${person.name} ${text.slice(end)}`;
    setText(next);
    setAsked(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + person.name.length + 1, start + person.name.length + 1);
    });
  };

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const written = text.trim();
    if (!written || busy) return;
    setBusy(true);
    setText("");
    if (!(await onSend(written))) setText((now) => now || written);
    setBusy(false);
  }
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) return void send();
    if (found.length === 0) return;
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step !== 0) setAt((chosen + step + found.length) % found.length);
    else if (e.key === "Enter" || e.key === "Tab") choose(found[chosen]!);
    else if (e.key === "Escape") setAsked(null);
    else return;
    e.preventDefault();
  };

  return (
    <form className="grid gap-2" onSubmit={(e) => void send(e)}>
      <label htmlFor={`${id}-text`} className="sr-only">
        {t.comment}
      </label>
      <Textarea
        ref={field}
        id={`${id}-text`}
        value={text}
        rows={3}
        maxLength={4000}
        placeholder={t.commentHint}
        data-escape={found.length > 0 ? "" : undefined}
        aria-autocomplete="list"
        aria-controls={found.length > 0 ? `${id}-people` : undefined}
        aria-activedescendant={found.length > 0 ? `${id}-${chosen}` : undefined}
        onChange={(e) => {
          setText(e.target.value);
          look(e.target);
        }}
        onKeyDown={keys}
        onBlur={() => setAsked(null)}
      />
      {found.length > 0 ? (
        <ul
          id={`${id}-people`}
          role="listbox"
          aria-label={t.people}
          className="m-0 -mt-1 list-none rounded-lg bg-surface p-1 shadow-pop"
        >
          {found.map((person, i) => (
            <li
              key={person.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === chosen}
              className={cn(
                "flex min-h-8 cursor-pointer items-center rounded-md px-2 text-sm hover:bg-hover touch:min-h-tap",
                i === chosen && "bg-hover",
              )}
              // Before the field loses the focus, and with it this list.
              onPointerDown={(e) => {
                e.preventDefault();
                choose(person);
              }}
            >
              {person.name}
            </li>
          ))}
        </ul>
      ) : null}
      <Button type="submit" className="justify-self-start" disabled={busy || !text.trim()}>
        {t.send}
      </Button>
    </form>
  );
}
