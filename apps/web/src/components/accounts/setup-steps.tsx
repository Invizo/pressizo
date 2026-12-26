"use client";

import { AlertIcon, Button, CheckIcon, ChevronDownIcon, InfoIcon, buttonClass, cn } from "@studio/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { accountsText as t } from "../../lib/accounts-text";
import type { GuideView } from "./accounts-manager";

/**
 * One step of the setup. It follows the connection map on Integrations: a dashed edge until the step is done, a ring
 * while it is on screen, then a tick and a filled line to the next one.
 */
export function Step({
  id,
  number,
  title,
  done,
  open,
  last,
  onToggle,
  children,
}: {
  id: string;
  number: number;
  title: string;
  done: boolean;
  open: boolean;
  last: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <li className="relative" data-state={done ? "done" : open ? "open" : "later"}>
      {last ? null : (
        <span aria-hidden="true" className="absolute -bottom-2 left-[21px] top-9 w-0.5">
          <span
            className={cn(
              "absolute inset-y-0 left-0 border-l-2 border-dashed border-input-border",
              done && "opacity-0",
            )}
          />
          <span
            className={cn(
              "absolute inset-0 origin-top bg-primary transition-transform duration-(--motion-link) ease-out",
              done ? "scale-y-100" : "scale-y-0",
            )}
          />
        </span>
      )}
      <h3 className="m-0">
        <button
          type="button"
          id={id}
          aria-expanded={open}
          aria-controls={`${id}-panel`}
          onClick={onToggle}
          className="flex min-h-10 w-full items-center gap-3 rounded-md px-2 py-1 text-left font-strong transition-colors duration-(--motion-fast) hover:bg-hover active:bg-pressed touch:min-h-tap"
        >
          <span
            aria-hidden="true"
            className={cn(
              "relative grid size-7 flex-none place-items-center rounded-full text-xs",
              done
                ? "bg-primary text-on-primary"
                : open
                  ? "border-2 border-primary bg-surface text-link"
                  : "border-2 border-dashed border-input-border bg-surface text-text-2",
            )}
          >
            {done ? <CheckIcon size={16} /> : number}
          </span>
          <span className="min-w-0 flex-1">
            {title}
            {done ? <span className="sr-only"> (done)</span> : null}
          </span>
          <ChevronDownIcon
            size={18}
            className={cn(
              "flex-none text-text-2 transition-transform duration-(--motion-fast)",
              open && "rotate-180",
            )}
          />
        </button>
      </h3>
      <div
        id={`${id}-panel`}
        role="region"
        aria-labelledby={id}
        hidden={!open}
        className="grid animate-[step-open_var(--motion-sheet)_ease-out] gap-3 pb-4 pl-12 pr-2 pt-1"
      >
        {children}
      </div>
    </li>
  );
}

export type SettingRow = {
  label: string;
  value: string;
  /** What the copy button says it copies. Absent: a choice in the portal, nothing to paste. */
  copyAs?: string | undefined;
  address?: boolean;
  testId?: string;
};

/** The exact fields of the developer portal and what goes in them. */
export function Settings({ rows }: { rows: SettingRow[] }) {
  const [result, setResult] = useState<{ value: string; ok: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!rows.length) return null;

  async function copy(value: string) {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(value);
      setResult({ value, ok: true });
      timer.current = setTimeout(() => setResult(null), 2500);
    } catch {
      setResult({ value, ok: false });
    }
  }

  return (
    <div className="grid gap-1">
      <dl className="m-0 divide-y divide-border rounded-md border border-border bg-surface-2">
        {rows.map((row) => {
          const copied = result?.ok && result.value === row.value;
          return (
            <div key={`${row.label} ${row.value}`} className="flex items-center gap-3 px-3 py-2">
              <div className="grid min-w-0 flex-1 gap-0.5">
                <dt className="text-xs text-text-2">{row.label}</dt>
                <dd
                  className={cn(
                    "m-0 [overflow-wrap:anywhere]",
                    row.address ? "select-all font-mono text-xs" : "font-medium",
                  )}
                  data-testid={row.testId}
                >
                  {row.value}
                </dd>
              </div>
              {row.copyAs ? (
                <Button
                  onClick={() => copy(row.value)}
                  aria-label={t.copyButton(row.copyAs)}
                  className="min-w-18 flex-none"
                >
                  {copied ? t.copied : t.copy}
                </Button>
              ) : null}
            </div>
          );
        })}
      </dl>
      <p role="status" className={result && !result.ok ? "text-xs text-crit" : "sr-only"}>
        {result ? (result.ok ? t.copied : t.copyFailed) : ""}
      </p>
    </div>
  );
}

/** `warn` is for what costs money or cannot be undone; the rest is `info`. */
export function StepNote({
  tone,
  testId,
  children,
}: {
  tone: "warn" | "info";
  testId?: string;
  children: ReactNode;
}) {
  const Icon = tone === "warn" ? AlertIcon : InfoIcon;
  return (
    <div
      className={cn(
        "flex gap-2 rounded-md px-3 py-2 text-xs",
        tone === "warn" ? "bg-warn-bg text-warn" : "bg-info-bg text-info",
      )}
    >
      <Icon size={16} className="flex-none" />
      <p data-testid={testId}>{children}</p>
    </div>
  );
}

export function PortalLink({ url, label }: { url: string; label: string }) {
  return (
    <a className={buttonClass()} href={url} target="_blank" rel="noopener noreferrer">
      {t.openPortal(label)}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/** What kind of app this is. Changing it changes the steps below at once. */
export function KindChoice({
  id,
  choice,
  value,
  onChange,
  error,
}: {
  id: string;
  choice: NonNullable<GuideView["choice"]>;
  value: string | null;
  onChange: (value: string) => void;
  error?: string | undefined;
}) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="p-0 pb-2 font-strong">{choice.label}</legend>
      <div className="grid gap-2 desktop:grid-cols-2">
        {choice.options.map((o) => (
          <label
            key={o.value}
            className="flex cursor-pointer gap-2.5 rounded-md border border-input-border px-3 py-2.5 transition-colors duration-(--motion-fast) hover:bg-hover has-checked:border-primary has-checked:bg-nav-on has-checked:shadow-[inset_0_0_0_1px_var(--color-primary)]"
          >
            <input
              type="radio"
              name={`${id}-kind`}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              aria-labelledby={`${id}-kind-${o.value}`}
              aria-describedby={`${id}-kind-${o.value}-help`}
              className="mt-0.5 size-4 flex-none accent-(--color-primary)"
            />
            <span className="grid gap-0.5">
              <span id={`${id}-kind-${o.value}`} className="font-medium">
                {o.label}
              </span>
              <span id={`${id}-kind-${o.value}-help`} className="text-xs text-text-2">
                {o.help}
              </span>
            </span>
          </label>
        ))}
      </div>
      {error ? (
        <p role="alert" className="pt-1 text-xs font-medium text-crit">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/** Background reading, closed until asked for. */
export function More({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group border-t border-border">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-md px-2 font-medium hover:bg-hover active:bg-pressed touch:min-h-tap [&::-webkit-details-marker]:hidden">
        <span className="flex-1">{title}</span>
        <ChevronDownIcon
          size={18}
          className="flex-none text-text-2 transition-transform duration-(--motion-fast) group-open:rotate-180"
        />
      </summary>
      <p className="px-2 pb-3 text-text-2">{children}</p>
    </details>
  );
}
