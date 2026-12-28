"use client";

import type { AppTerm, TermKind } from "@studio/core/apps/term-kinds";
import {
  Button,
  Field,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { termsText as t } from "../../lib/terms-text";
import { Alert } from "../integrations/alert";
import { send } from "../integrations/send";

/** A name with how many posts have it. */
export type CountedTerm = AppTerm & { posts: number };

const byName = (a: AppTerm, b: AppTerm) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });

/** The categories or the tags of one website: a form to add one, and the list beside or below it. */
export function TermsManager({
  app,
  kind,
  initial,
  csrfToken,
}: {
  app: string;
  kind: TermKind;
  initial: CountedTerm[];
  csrfToken: string;
}) {
  const router = useRouter();
  const id = useId();
  const words = t[kind];
  const path = `/api/apps/${app}/terms`;
  const field = useRef<HTMLInputElement>(null);
  const [terms, setTerms] = useState(initial);
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    // The page was read again: the server has the numbers, and what others changed.
    setSeen(initial);
    setTerms(initial);
  }
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** Read aloud after each change; on the screen the list itself shows it. */
  const [said, setSaid] = useState("");

  function changed(next: CountedTerm[], message: string) {
    setTerms(next.sort(byName));
    setSaid(message);
    // The numbers beside the names, and the pages the browser kept, come from the server.
    router.refresh();
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setFailed(null);
    const result = await send(path, csrfToken, { kind, name });
    setBusy(false);
    field.current?.focus();
    if (!result.ok) return setError(result.message ?? t.failed);
    const term = result.data!.term as AppTerm;
    setName("");
    changed([...terms, { ...term, posts: 0 }], t.added(term.name));
  }

  async function remove(term: CountedTerm) {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    const result = await send(`${path}/${term.id}`, csrfToken, undefined, "DELETE");
    setBusy(false);
    if (!result.ok) return setFailed(result.message ?? t.failed);
    // Its button goes with it, so the keyboard continues at the field.
    field.current?.focus();
    changed(
      terms.filter((other) => other.id !== term.id),
      t.removed(term.name),
    );
  }

  return (
    <div className="grid items-start gap-6 @3xl:grid-cols-[18rem_minmax(0,1fr)]">
      <form onSubmit={add} noValidate className="grid gap-3">
        <Field id={`${id}-new`} label={words.field} error={error ?? undefined}>
          <Input
            ref={field}
            value={name}
            readOnly={busy}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Button type="submit" variant="primary" className="justify-self-start" disabled={busy}>
          {words.add}
        </Button>
        <p className="text-xs text-text-2">{t.keepsWords}</p>
      </form>

      <div className="grid gap-3">
        {failed ? <Alert>{failed}</Alert> : null}
        {terms.length === 0 ? (
          <p className="border-t border-border pt-3 text-text-2">{words.empty}</p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border bg-surface">
            <Table label={words.heading}>
              <TableHead>
                <tr>
                  <TableHeaderCell>{t.nameColumn}</TableHeaderCell>
                  <TableHeaderCell className="text-right">{t.postsColumn}</TableHeaderCell>
                  <TableHeaderCell>
                    <span className="sr-only">{t.actionsColumn}</span>
                  </TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {terms.map((term) =>
                  renaming === term.id ? (
                    <TableRow key={term.id}>
                      <TableCell colSpan={3}>
                        <RenameTerm
                          term={term}
                          path={`${path}/${term.id}`}
                          csrfToken={csrfToken}
                          onDone={(renamed) => {
                            setRenaming(null);
                            if (renamed)
                              changed(
                                terms.map((other) =>
                                  other.id === renamed.id ? { ...other, ...renamed } : other,
                                ),
                                t.renamed(term.name, renamed.name),
                              );
                          }}
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    <TableRow key={term.id}>
                      <TableCell className="w-full font-medium [overflow-wrap:anywhere]">
                        {term.name}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{term.posts}</TableCell>
                      <TableCell>
                        <span className="flex justify-end gap-2">
                          <Button
                            id={`rename-${term.id}`}
                            aria-label={t.renameLabel(term.name)}
                            onClick={() => setRenaming(term.id)}
                          >
                            {t.rename}
                          </Button>
                          <Button
                            aria-label={t.removeLabel(term.name)}
                            disabled={busy}
                            onClick={() => remove(term)}
                          >
                            {t.remove}
                          </Button>
                        </span>
                      </TableCell>
                    </TableRow>
                  ),
                )}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
      <p role="status" className="sr-only">
        {said}
      </p>
    </div>
  );
}

function RenameTerm({
  term,
  path,
  csrfToken,
  onDone,
}: {
  term: AppTerm;
  path: string;
  csrfToken: string;
  /** With the new term, or null when nothing was changed. */
  onDone: (renamed: AppTerm | null) => void;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(term.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function done(renamed: AppTerm | null) {
    // The row is drawn again with its buttons; the focus goes back to the one that was pressed.
    flushSync(() => onDone(renamed));
    document.getElementById(`rename-${term.id}`)?.focus();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await send(path, csrfToken, { name });
    if (result.ok) return done(result.data!.term as AppTerm);
    setBusy(false);
    setError(result.message ?? t.failed);
    field.current?.focus();
  }

  return (
    <form onSubmit={save} noValidate className="flex flex-wrap items-start gap-2 py-1">
      <div className="min-w-48 flex-1 basis-48">
        <Field id={id} label={t.newName(term.name)} error={error ?? undefined}>
          <Input
            ref={field}
            autoFocus
            value={name}
            readOnly={busy}
            autoComplete="off"
            onFocus={(e) => e.target.select()}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
      </div>
      {/* As high as the label, so the buttons stand beside the field. */}
      <div className="mt-6 flex gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          {t.save}
        </Button>
        <Button onClick={() => done(null)} disabled={busy}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}
