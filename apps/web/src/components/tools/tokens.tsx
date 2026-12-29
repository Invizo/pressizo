"use client";

import { SCOPE_TEXT, TOOL_SCOPES, type ToolScope } from "@studio/core/tools/scopes";
import { Button, Dialog, DialogClose, DialogContent, DialogTrigger, Field, Input, Select } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { toolsText as t } from "../../lib/tools-text";
import { Choice, Choices, choiceRow } from "../forms/choice";
import { send } from "./api";
import { CopyText } from "./copy-text";

export type AppOption = { slug: string; name: string };
export type NewToken = { id: string; name: string; token: string };

const DAYS = [7, 30, 90, 365] as const;
const START = { name: "", scopes: ["read"] as ToolScope[], days: "90", limited: false, apps: [] as string[] };

const endDate = (days: number, timeZone: string): string =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone }).format(
    new Date(Date.now() + days * 86_400_000),
  );

type Problem = { field: string | undefined; message: string };

export function Tick({
  label,
  help,
  checked,
  onChange,
}: {
  label: string;
  help?: string | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className={choiceRow}>
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 shrink-0"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={help ? `${id}-help` : undefined}
      />
      <span className="min-w-0">
        {label}
        {help ? (
          <span id={`${id}-help`} className="block text-xs text-text-2">
            {help}
          </span>
        ) : null}
      </span>
    </label>
  );
}

const FieldProblem = ({ problem, field }: { problem: Problem | null; field: string }) =>
  problem?.field === field ? (
    <p role="alert" className="text-xs font-medium text-crit">
      {problem.message}
    </p>
  ) : null;

/** Makes an access token. Reading is chosen at the start, publishing never is. */
export function CreateToken({
  csrfToken,
  apps,
  timeZone,
  readOnly,
  publishing,
  onCreated,
}: {
  csrfToken: string;
  /** The member's own apps. With one or none there is nothing to limit. */
  apps: readonly AppOption[];
  timeZone: string;
  /** The workspace settings, so a scope without effect says so. */
  readOnly: boolean;
  publishing: boolean;
  onCreated: (made: NewToken) => void;
}) {
  const router = useRouter();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(START);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setForm(START);
      setProblem(null);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    const result = await send<NewToken>("POST", "/api/tools/tokens", csrfToken, {
      name: form.name,
      scopes: form.scopes,
      days: Number(form.days),
      apps: form.limited ? form.apps : null,
    });
    setBusy(false);
    // What was typed stays, so a failed request can simply be sent again.
    if (!result.ok) {
      setProblem({ field: result.field, message: result.message });
      return;
    }
    setOpen(false);
    onCreated(result.data);
    router.refresh();
  }

  const effect = (scope: ToolScope): string => {
    const note =
      (scope === "write" || scope === "publish") && readOnly
        ? t.writingOff
        : scope === "publish" && !publishing
          ? t.publishingOff
          : "";
    return [SCOPE_TEXT[scope].description, note].filter(Boolean).join(" ");
  };
  const toggled = <T,>(list: readonly T[], item: T, on: boolean): T[] =>
    on ? [...list, item] : list.filter((x) => x !== item);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button>{t.create}</Button>
      </DialogTrigger>
      <DialogContent
        title={t.createTitle}
        description={t.createIntro}
        footer={
          <>
            <DialogClose asChild>
              <Button>{t.cancel}</Button>
            </DialogClose>
            <Button variant="primary" type="submit" form={formId} disabled={busy}>
              {busy ? t.creating : t.createSubmit}
            </Button>
          </>
        }
      >
        <form id={formId} onSubmit={submit} className="grid gap-4" noValidate>
          <Field
            id="token-name"
            label={t.nameLabel}
            help={t.nameHelp}
            error={problem?.field === "name" ? problem.message : undefined}
          >
            <Input
              autoComplete="off"
              maxLength={60}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <Choices legend={t.scopesLegend}>
            {TOOL_SCOPES.map((scope) => (
              <Tick
                key={scope}
                label={SCOPE_TEXT[scope].label}
                help={effect(scope)}
                checked={form.scopes.includes(scope)}
                onChange={(on) => setForm({ ...form, scopes: toggled(form.scopes, scope, on) })}
              />
            ))}
            <FieldProblem problem={problem} field="scopes" />
          </Choices>
          <Field
            id="token-days"
            label={t.daysLabel}
            error={problem?.field === "days" ? problem.message : undefined}
          >
            <Select
              options={DAYS.map((n) => ({ value: String(n), label: t.days(n, endDate(n, timeZone)) }))}
              value={form.days}
              onValueChange={(days) => setForm({ ...form, days })}
            />
          </Field>
          {apps.length > 1 ? (
            <Choices legend={t.appsLegend}>
              <Choice
                name="token-apps"
                label={t.allApps}
                checked={!form.limited}
                onChange={() => setForm({ ...form, limited: false })}
              />
              <Choice
                name="token-apps"
                label={t.someApps}
                checked={form.limited}
                onChange={() => setForm({ ...form, limited: true })}
              />
              {form.limited ? (
                <div className="grid gap-x-4 pl-6 sm:grid-cols-2">
                  {apps.map((app) => (
                    <Tick
                      key={app.slug}
                      label={app.name}
                      checked={form.apps.includes(app.slug)}
                      onChange={(on) => setForm({ ...form, apps: toggled(form.apps, app.slug, on) })}
                    />
                  ))}
                </div>
              ) : null}
              <FieldProblem problem={problem} field="apps" />
            </Choices>
          ) : null}
          {problem && !["name", "scopes", "days", "apps"].includes(problem.field ?? "") ? (
            <p role="alert" className="text-sm font-medium text-crit">
              {problem.message}
            </p>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The new token, on the page rather than in the dialog, so closing something by accident does not lose it. */
export function TokenOnce({ made, onDone }: { made: NewToken; onDone: () => void }) {
  return (
    <section
      aria-labelledby="token-once"
      className="grid gap-2 rounded-md bg-warn-bg p-3"
      data-testid="new-token"
    >
      <div className="text-warn">
        <h3 id="token-once" className="font-strong [overflow-wrap:anywhere]">
          {t.onceHeading(made.name)}
        </h3>
        <p>{t.onceBody}</p>
      </div>
      <CopyText label={t.onceLabel} value={made.token} rows={2} hideLabel />
      <Button className="justify-self-start" onClick={onDone}>
        {t.onceDone}
      </Button>
    </section>
  );
}
