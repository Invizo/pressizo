"use client";

import { remindDays } from "@studio/core/website/remind";
import { Button, Dialog, DialogClose, DialogContent, Field, Input, Select } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { websiteText as t } from "../../lib/website-text";
import { send } from "../tools/api";
import { CopyText } from "../tools/copy-text";
import type { AppOption } from "../tools/tokens";

const LIMITS = [60, 120, 600] as const;
const DAYS = [30, 90] as const;
const NEVER = "never";

const lastDay = (days: number, timeZone: string): string =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone }).format(
    new Date(Date.now() + days * 86_400_000),
  );

type Made = { id: string; name: string; key: string };

/**
 * Asks for the key, then shows it once in the same window. It stands outside everything that changes when a first key
 * exists, so the refresh behind it cannot take the shown key away.
 */
export function CreateKey({
  open,
  onOpenChange,
  onClosed,
  apps,
  timeZone,
  csrfToken,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** After the window with the new key: the button that opened it may be gone. */
  onClosed: () => void;
  apps: readonly AppOption[];
  timeZone: string;
  csrfToken: string;
}) {
  const router = useRouter();
  const formId = useId();
  const start = { name: "", app: apps[0]?.slug ?? "", perMinute: "120", days: "90" };
  const [form, setForm] = useState(start);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field: string | undefined; message: string } | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  // The apps change with the choice in the sidebar, and this window stays: it may be showing a key.
  const app = apps.some((a) => a.slug === form.app) ? form.app : start.app;
  const errorOf = (field: string) => (problem?.field === field ? problem.message : undefined);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = await send<Made>("POST", "/api/website-keys", csrfToken, {
      name: form.name,
      app,
      perMinute: Number(form.perMinute),
      days: form.days === NEVER ? null : Number(form.days),
    });
    setBusy(false);
    if (!result.ok) {
      setProblem({ field: result.field, message: result.message });
      if (result.field === "name") document.getElementById("website-key-name")?.focus();
      return;
    }
    setMade(result.data);
    router.refresh();
  }

  function closed(event: Event) {
    if (made) {
      event.preventDefault();
      onClosed();
    }
    setMade(null);
    setForm(start);
    setProblem(null);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {made ? (
        <DialogContent
          title={t.onceTitle(made.name)}
          onCloseAutoFocus={closed}
          footer={
            <DialogClose asChild>
              <Button variant="primary">{t.onceDone}</Button>
            </DialogClose>
          }
        >
          <p role="status" className="rounded-md bg-warn-bg p-3 text-warn">
            {t.onceBody}
          </p>
          <CopyText label={t.onceLabel} value={made.key} rows={3} />
          <p className="text-text-2 [overflow-wrap:anywhere]">{t.onceWhere}</p>
        </DialogContent>
      ) : (
        <DialogContent
          title={t.createTitle}
          onCloseAutoFocus={closed}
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
            <Field id="website-key-name" label={t.nameLabel} help={t.nameHelp} error={errorOf("name")}>
              <Input
                autoComplete="off"
                maxLength={60}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field id="website-key-app" label={t.appLabel} help={t.appHelp} error={errorOf("app")}>
              <Select
                options={apps.map((a) => ({ value: a.slug, label: a.name }))}
                value={app}
                onValueChange={(slug) => setForm({ ...form, app: slug })}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                id="website-key-limit"
                label={t.limitLabel}
                help={t.limitHelp}
                error={errorOf("perMinute")}
              >
                <Select
                  options={LIMITS.map((n) => ({ value: String(n), label: String(n) }))}
                  value={form.perMinute}
                  onValueChange={(perMinute) => setForm({ ...form, perMinute })}
                />
              </Field>
              <Field
                id="website-key-days"
                label={t.daysLabel}
                help={form.days === NEVER ? t.daysHelpNever : t.daysHelp(remindDays(Number(form.days)))}
                error={errorOf("days")}
              >
                <Select
                  options={[
                    ...DAYS.map((n) => ({ value: String(n), label: t.days(n, lastDay(n, timeZone)) })),
                    { value: NEVER, label: t.neverEnds },
                  ]}
                  value={form.days}
                  onValueChange={(days) => setForm({ ...form, days })}
                />
              </Field>
            </div>
            {problem && !["name", "app", "perMinute", "days"].includes(problem.field ?? "") ? (
              <p role="alert" className="text-sm font-medium text-crit">
                {problem.message}
              </p>
            ) : null}
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}
