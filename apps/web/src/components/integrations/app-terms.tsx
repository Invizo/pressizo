"use client";

import { TERM_KINDS, type AppTerm, type TermKind } from "@studio/core/apps/term-kinds";
import { Button, Dialog, DialogClose, DialogContent, DialogTrigger, Field, Input } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { integrationsText as t } from "../../lib/integrations-text";
import { Alert } from "./alert";
import { send } from "./send";

const byName = (a: AppTerm, b: AppTerm) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });

/** The last row of an app's card: how many categories and tags it has, and the dialog that keeps them. */
export function AppTerms({
  app,
  canEdit,
  csrfToken,
}: {
  app: { slug: string; name: string; terms: AppTerm[] };
  canEdit: boolean;
  csrfToken: string;
}) {
  const [open, setOpen] = useState(false);
  const [terms, setTerms] = useState(app.terms);
  /** Read aloud after each change; on the screen the list itself shows it. */
  const [said, setSaid] = useState("");
  const of = (list: AppTerm[], kind: TermKind) => list.filter((term) => term.kind === kind);
  const counts = TERM_KINDS.map((kind) => t[kind].count(of(app.terms, kind).length)).join(", ");

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) return;
    setTerms(app.terms);
    setSaid("");
  }

  return (
    <div className="flex min-h-tap items-center gap-3 border-t border-border px-4 py-2">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t.terms}</p>
        <p className="text-xs text-text-2">{app.terms.length === 0 ? t.termsNone : counts}</p>
      </div>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogTrigger asChild>
          <Button aria-label={canEdit ? t.termsEditLabel(app.name) : t.termsViewLabel(app.name)}>
            {canEdit ? t.termsEdit : t.termsView}
          </Button>
        </DialogTrigger>
        <DialogContent
          size="wide"
          title={t.termsTitle(app.name)}
          description={
            <>
              {t.termsBody} {t.termsInEditor}
            </>
          }
          footer={
            <DialogClose asChild>
              <Button>{t.termsDone}</Button>
            </DialogClose>
          }
        >
          {TERM_KINDS.map((kind) => (
            <TermList
              key={kind}
              kind={kind}
              terms={of(terms, kind)}
              path={`/api/apps/${app.slug}/terms`}
              canEdit={canEdit}
              csrfToken={csrfToken}
              onChange={(change, message) => {
                setTerms((now) => change(now).sort(byName));
                setSaid(message);
              }}
            />
          ))}
          <p role="status" className="sr-only">
            {said}
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type Change = (now: AppTerm[]) => AppTerm[];

function TermList({
  kind,
  terms,
  path,
  canEdit,
  csrfToken,
  onChange,
}: {
  kind: TermKind;
  terms: AppTerm[];
  path: string;
  canEdit: boolean;
  csrfToken: string;
  onChange: (change: Change, message: string) => void;
}) {
  const router = useRouter();
  const id = useId();
  const words = t[kind];
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  async function add(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setFailed(null);
    const result = await send(path, csrfToken, { kind, name });
    setBusy(false);
    field.current?.focus();
    if (!result.ok) {
      setError(result.message ?? t.failed);
      return;
    }
    const term = result.data!.term as AppTerm;
    setName("");
    onChange((now) => [...now, term], t.termAdded(term.name));
    router.refresh();
  }

  async function remove(term: AppTerm) {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    const result = await send(`${path}/${term.id}`, csrfToken, undefined, "DELETE");
    setBusy(false);
    if (!result.ok) {
      setFailed(result.message ?? t.failed);
      return;
    }
    // Its button goes with it, so the keyboard continues at the field above.
    field.current?.focus();
    onChange((now) => now.filter((other) => other.id !== term.id), t.termRemoved(term.name));
    router.refresh();
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="grid gap-3 border-t border-border pt-4">
      <h3 id={`${id}-heading`} className="flex items-baseline gap-2 font-strong">
        {words.heading}
        {terms.length > 0 ? (
          <span className="text-xs font-normal tabular-nums text-text-2">{terms.length}</span>
        ) : null}
      </h3>
      {canEdit ? (
        <form onSubmit={add} noValidate className="flex flex-wrap items-start gap-2">
          <div className="min-w-48 flex-1 basis-48">
            <Field id={`${id}-new`} label={words.field} error={error ?? undefined}>
              <Input
                ref={field}
                value={name}
                readOnly={busy}
                autoComplete="off"
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
          </div>
          {/* As high as the label, so the button stands beside the field. */}
          <Button type="submit" className="mt-6" disabled={busy}>
            {words.add}
          </Button>
        </form>
      ) : null}
      {failed ? <Alert>{failed}</Alert> : null}
      {terms.length === 0 ? (
        <p className="text-text-2">{words.empty}</p>
      ) : (
        <ul className="m-0 grid list-none divide-y divide-border rounded-md border border-border p-0">
          {terms.map((term) =>
            renaming === term.id ? (
              <li key={term.id} className="px-3 py-2">
                <RenameTerm
                  term={term}
                  path={`${path}/${term.id}`}
                  csrfToken={csrfToken}
                  onDone={(renamed) => {
                    setRenaming(null);
                    if (!renamed) return;
                    onChange(
                      (now) => now.map((other) => (other.id === renamed.id ? renamed : other)),
                      t.termRenamed(term.name, renamed.name),
                    );
                    router.refresh();
                  }}
                />
              </li>
            ) : (
              <li key={term.id} className="flex min-h-tap flex-wrap items-center gap-2 px-3 py-1.5">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{term.name}</span>
                {canEdit ? (
                  <span className="flex flex-none gap-2">
                    <Button
                      id={`rename-${term.id}`}
                      aria-label={t.termRenameLabel(term.name)}
                      onClick={() => setRenaming(term.id)}
                    >
                      {t.termRename}
                    </Button>
                    <Button
                      aria-label={t.removeAppLabel(term.name)}
                      disabled={busy}
                      onClick={() => remove(term)}
                    >
                      {t.termRemove}
                    </Button>
                  </span>
                ) : null}
              </li>
            ),
          )}
        </ul>
      )}
    </section>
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
    onDone(renamed);
    // The row is drawn again with its buttons; the focus goes back to the one that was pressed.
    requestAnimationFrame(() => document.getElementById(`rename-${term.id}`)?.focus());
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
    <form onSubmit={save} noValidate className="grid gap-2">
      <Field id={id} label={t.termNewName(term.name)} error={error ?? undefined}>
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
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          {t.termSave}
        </Button>
        <Button onClick={() => done(null)} disabled={busy}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}
