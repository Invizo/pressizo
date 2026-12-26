"use client";

import { Button, Dialog, DialogContent, DialogTrigger, Field, controlClass, useToast } from "@studio/ui";
import { stepsFor, type SetupStep } from "@studio/networks/setup-steps";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { accountsText as t } from "../../lib/accounts-text";
import type { GuideView, NetworkView, SetupView } from "./accounts-manager";
import {
  firstKind,
  isStepDone,
  provenBySave,
  readProgress,
  ticksKey,
  writeProgress,
  type Progress,
} from "./setup-progress";
import { KindChoice, More, PortalLink, Settings, Step, StepNote, type SettingRow } from "./setup-steps";

type Result = { ok: boolean; message?: string; field?: string };

async function send(
  method: "PUT" | "DELETE",
  network: string,
  csrfToken: string,
  body?: unknown,
): Promise<Result> {
  try {
    const res = await fetch(`/api/accounts/setup/${network}`, {
      method,
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
    });
    const data = (await res.json().catch(() => ({}))) as { message?: string; field?: string };
    return res.ok
      ? { ok: true, message: data.message }
      : { ok: false, message: data.message ?? t.failed, field: data.field };
  } catch {
    return { ok: false, message: t.noNetwork };
  }
}

/** A fixed format and zone, so the server render and the browser agree. */
export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso));
}

function SourceNote({ setup }: { setup: SetupView }) {
  if (setup.unreadable) return <StepNote tone="warn">{t.unreadableBody}</StepNote>;
  if (setup.secretSaved && setup.updatedAt)
    return <p className="text-xs text-text-2">{t.sourceStored(formatDate(setup.updatedAt))}</p>;
  return null;
}

/** What to set in the portal at this step: its fixed settings, then the callback addresses if they belong here. */
function rowsOf(step: SetupStep, guide: GuideView): SettingRow[] {
  const settings = (step.settings ?? []).map((s) => ({
    label: s.label,
    value: s.value,
    copyAs: s.copy ? s.value : undefined,
  }));
  if (step.shows !== "callbacks") return settings;
  const one = guide.callbacks.length === 1;
  const addresses = guide.callbacks.map((c) => ({
    label: one ? (step.addressField ?? t.callbackHeading) : t.callbackName(c.name),
    value: c.address,
    copyAs: t.callbackName(c.name),
    address: true,
    testId: `callback-${c.network}`,
  }));
  return [...settings, ...addresses];
}

type Failure = { message: string; field?: string | undefined };

/** The two values, at the end of the road. A saved secret never comes back to the browser. */
function Values({
  network,
  guide,
  setup,
  formId,
  csrfToken,
  access,
  onAccessError,
  onSaved,
  onRemoved,
}: {
  network: NetworkView;
  guide: GuideView;
  setup: SetupView;
  formId: string;
  csrfToken: string;
  /** Sent with the values when the server keeps the kind of app. */
  access: string | null;
  onAccessError: (message: string | null) => void;
  onSaved: (message: string | undefined) => void;
  onRemoved: (message: string | undefined) => void;
}) {
  const [clientId, setClientId] = useState(setup.clientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<null | "save" | "remove">(null);
  const [error, setError] = useState<Failure | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [idField, secretField] = guide.fields;
  if (!idField || !secretField) return null;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy("save");
    setError(null);
    onAccessError(null);
    const result = await send("PUT", network.id, csrfToken, {
      clientId,
      clientSecret,
      ...(access ? { access } : {}),
    });
    setBusy(null);
    if (result.ok) return onSaved(result.message);
    const message = result.message ?? t.failed;
    if (result.field === "access") return onAccessError(message);
    setError({ message, field: result.field });
    if (result.field) document.getElementById(`${formId}-${result.field}`)?.focus();
  }

  async function remove() {
    setBusy("remove");
    setError(null);
    const result = await send("DELETE", network.id, csrfToken);
    setBusy(null);
    if (result.ok) return onRemoved(result.message);
    setError({ message: result.message ?? t.failed });
  }

  return (
    <form onSubmit={save} className="grid gap-3" noValidate autoComplete="off">
      <Field
        id={`${formId}-clientId`}
        label={idField.label}
        help={idField.help}
        error={error?.field === "clientId" ? error.message : undefined}
      >
        <input
          className={controlClass}
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          autoCapitalize="none"
          spellCheck={false}
        />
      </Field>
      <div className="relative">
        <Field
          id={`${formId}-clientSecret`}
          label={secretField.label}
          help={setup.secretSaved ? `${t.secretSaved}. ${secretField.help}` : secretField.help}
          error={error?.field === "clientSecret" ? error.message : undefined}
        >
          <input
            className={controlClass}
            type={shown && clientSecret ? "text" : "password"}
            value={clientSecret}
            placeholder={setup.secretSaved ? t.secretSavedPlaceholder : undefined}
            onChange={(e) => setClientSecret(e.target.value)}
            autoComplete="new-password"
            autoCapitalize="none"
            spellCheck={false}
          />
        </Field>
        <button
          type="button"
          aria-label={shown ? t.hideSecret : t.showSecret}
          disabled={!clientSecret}
          onClick={() => setShown(!shown)}
          className="absolute -top-1 right-0 rounded-sm px-2 py-1 text-xs font-medium text-link hover:bg-hover active:bg-pressed disabled:text-text-2"
        >
          {shown ? t.hide : t.show}
        </button>
      </div>
      {guide.coverage.length > 1 ? (
        <p className="text-xs text-text-2">{t.setupCovers(guide.coverage.join(" and "))}</p>
      ) : null}
      {error && !error.field ? (
        <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-xs font-medium text-crit">
          {error.message}
        </p>
      ) : null}
      <SourceNote setup={setup} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" type="submit" disabled={busy !== null}>
          {busy === "save" ? t.savingSetup : t.saveSetup}
        </Button>
        {setup.source === "stored" && !confirming ? (
          <Button variant="critical" onClick={() => setConfirming(true)} disabled={busy !== null}>
            {t.removeSetup}
          </Button>
        ) : null}
      </div>
      {setup.source === "stored" && confirming ? (
        <div
          role="group"
          aria-label={t.removeTitle(network.name)}
          className="grid gap-2 rounded-md bg-crit-bg px-3 py-2"
        >
          <p className="font-medium text-crit">{t.removeTitle(network.name)}</p>
          <p className="text-text">{t.removeBody}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="critical" onClick={remove} disabled={busy !== null}>
              {busy === "remove" ? t.removing : t.removeConfirm}
            </Button>
            <Button onClick={() => setConfirming(false)} disabled={busy !== null}>
              {t.keepSetup}
            </Button>
          </div>
        </div>
      ) : null}
    </form>
  );
}

/** Everything in the popup. It is made anew each time the popup opens, so typed values never outlive it. */
function SetupDialog({
  network,
  guide,
  setup,
  csrfToken,
  startWith,
  onClose,
}: {
  network: NetworkView;
  guide: GuideView;
  setup: SetupView;
  csrfToken: string;
  startWith?: string | undefined;
  onClose: (message: string) => void;
}) {
  const formId = useId();
  const [progress, setProgress] = useState<Progress>(() => readProgress(guide));
  const [kind, setKind] = useState(() => firstKind(guide, setup, progress, startWith));
  const steps = stepsFor(guide, kind);
  const key = ticksKey(guide, kind);

  const isDone = (step: SetupStep, now = progress, forKind = kind) =>
    isStepDone(step, guide, setup, now, forKind);
  const firstOpen = (forKind: string | null) => {
    const list = stepsFor(guide, forKind);
    return (list.find((s) => !isDone(s, progress, forKind)) ?? list.at(-1))?.id ?? null;
  };

  // Saved values that can no longer be read are entered again; the steps before them are not repeated.
  const [open, setOpen] = useState<string | null>(() =>
    setup.unreadable ? (steps.at(-1)?.id ?? null) : firstOpen(kind),
  );
  const [accessError, setAccessError] = useState<string | null>(null);
  const moveTo = useRef<string | null>(null);
  const domId = (step: string) => `${formId}-step-${step}`;

  // After "Done, next step" the button that was pressed is gone, so the keyboard goes to the step that opened.
  useEffect(() => {
    if (!moveTo.current) return;
    const button = document.getElementById(moveTo.current);
    moveTo.current = null;
    button?.focus();
    button?.closest("li")?.scrollIntoView?.({ block: "nearest" });
  }, [open]);

  function remember(next: Progress) {
    setProgress(next);
    writeProgress(guide, next);
  }

  function tick(step: SetupStep, done: boolean) {
    const others = (progress.ticks[key] ?? []).filter((id) => id !== step.id);
    const next = { kind, ticks: { ...progress.ticks, [key]: done ? [...others, step.id] : others } };
    remember(next);
    if (!done) return;
    const later = steps.slice(steps.indexOf(step) + 1);
    const target = later.find((s) => !isDone(s, next)) ?? later[0];
    if (!target) return;
    moveTo.current = domId(target.id);
    setOpen(target.id);
  }

  function choose(value: string) {
    setKind(value);
    setAccessError(null);
    remember({ ...progress, kind: value });
    setOpen(firstOpen(value));
  }

  const locked = setup.lockedByServer;
  return (
    <DialogContent
      size="wide"
      title={t.setupTitle(guide.coverage.join(" and "))}
      description={guide.intro}
      footer={
        <>
          <p className="mr-auto self-center text-xs text-text-2">
            {t.stepsDone(steps.filter((s) => isDone(s)).length, steps.length)}
          </p>
          {guide.portalUrl ? <PortalLink url={guide.portalUrl} label={guide.portalLabel} /> : null}
        </>
      }
    >
      <div className="grid gap-4" data-testid={`setup-${network.id}`}>
        {guide.choice && !(locked && guide.choice.saved) ? (
          <KindChoice
            id={formId}
            choice={guide.choice}
            value={kind}
            onChange={choose}
            error={accessError ?? undefined}
          />
        ) : null}
        <ol aria-label={t.stepsLabel} className="m-0 grid list-none gap-2 p-0">
          {steps.map((step, i) => {
            const done = isDone(step);
            const ticked = done && !provenBySave(step, guide, setup, kind);
            return (
              <Step
                key={step.id}
                id={domId(step.id)}
                number={i + 1}
                title={step.title}
                done={done}
                open={open === step.id}
                last={i === steps.length - 1}
                onToggle={() => setOpen(open === step.id ? null : step.id)}
              >
                <p>{step.body}</p>
                <Settings rows={rowsOf(step, guide)} />
                {step.warning ? <StepNote tone="warn">{step.warning}</StepNote> : null}
                {step.note ? <StepNote tone="info">{step.note}</StepNote> : null}
                {step.shows === "callbacks" && guide.addressNote ? (
                  <StepNote tone="info" testId="address-note">
                    {guide.addressNote}
                  </StepNote>
                ) : null}
                {step.shows !== "values" ? (
                  done && !ticked ? null : (
                    <div>
                      <Button variant={ticked ? "plain" : "default"} onClick={() => tick(step, !ticked)}>
                        {ticked ? t.stepNotDone : t.stepDone}
                      </Button>
                    </div>
                  )
                ) : locked ? (
                  <StepNote tone="info" testId="source-server">
                    <span className="font-medium">{t.sourceServer}.</span> {t.sourceServerBody}
                  </StepNote>
                ) : (
                  <Values
                    network={network}
                    guide={guide}
                    setup={setup}
                    formId={formId}
                    csrfToken={csrfToken}
                    access={guide.choice?.saved ? kind : null}
                    onAccessError={setAccessError}
                    onSaved={(message) => onClose(message ?? t.setupSaved(guide.coverage.join(" and ")))}
                    onRemoved={(message) => {
                      writeProgress(guide, null);
                      onClose(message ?? "");
                    }}
                  />
                )}
              </Step>
            );
          })}
        </ol>
        <div>
          <More title={t.permissionsHeading}>{guide.permissionsNote}</More>
          <More title={t.reviewHeading}>{guide.reviewNote}</More>
        </div>
      </div>
    </DialogContent>
  );
}

/**
 * The "Set up" button and its popup: the steps in the developer portal, then the two values. Owner only.
 * `startWith` is the kind of app shown first, when neither the saved values nor this browser know one.
 */
export function NetworkSetup({
  network,
  csrfToken,
  label,
  startWith,
}: {
  network: NetworkView;
  csrfToken: string;
  /** What the button says, and its full name where that is not enough by itself. */
  label?: { text: string; name?: string; plain?: boolean };
  startWith?: string | undefined;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const { guide, setup } = network;
  if (!guide || !setup) return null;
  const text =
    label?.text ?? (network.ready ? t.changeSetupButton(network.name) : t.setupButton(network.name));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant={label?.plain ? "plain" : "default"}
          aria-label={label?.name}
          className={label?.plain ? "min-w-7 touch:min-w-tap" : undefined}
        >
          {text}
        </Button>
      </DialogTrigger>
      {open ? (
        <SetupDialog
          network={network}
          guide={guide}
          setup={setup}
          csrfToken={csrfToken}
          startWith={startWith}
          onClose={(message) => {
            setOpen(false);
            toast.show({ title: message, tone: "success" });
            router.refresh();
          }}
        />
      ) : null}
    </Dialog>
  );
}
