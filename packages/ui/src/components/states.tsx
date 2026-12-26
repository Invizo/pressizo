import type { ReactNode } from "react";
import { AlertIcon, LockIcon } from "../icons";
import { messages } from "../messages";
import { Button } from "./button";
import { cn } from "./cn";

const panel = "grid justify-items-center gap-2 rounded-lg bg-surface px-4 py-10 text-center shadow-card";

/** Shown while data loads. It says what is loading; the grey rows are decoration and do not pulse. */
export function LoadingState({ what, rows = 4 }: { what: string; rows?: number }) {
  return (
    <div role="status" aria-busy="true" className="grid gap-3 rounded-lg bg-surface p-4 shadow-card">
      <p className="font-medium text-text-2">{messages.states.loading(what)}</p>
      <div aria-hidden="true" className="grid gap-3">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="grid grid-cols-[40px_1fr_80px] items-center gap-4">
            <span className="h-10 rounded-md bg-pressed" />
            <span className="h-3 rounded-sm bg-pressed" />
            <span className="h-3 rounded-sm bg-pressed" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Nothing to show. Say why it is empty and give the one action that fills it. */
export function EmptyState({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn(panel, className)}>
      <h2 className="text-md font-strong">{title}</h2>
      <p className="max-w-[46ch] text-text-2">{description}</p>
      {action ? <div className="mt-2">{action}</div> : null}
    </section>
  );
}

/** A load that failed: what failed, why if known, and Try again. */
export function ErrorState({
  what,
  reason,
  onRetry,
  className,
}: {
  what: string;
  reason?: string;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <section role="alert" className={cn(panel, "bg-crit-bg text-crit shadow-none", className)}>
      <AlertIcon size={24} />
      <h2 className="text-md font-strong">{messages.states.loadFailed(what)}</h2>
      <p className="max-w-[46ch]">{reason ?? messages.states.loadFailedNoReason}</p>
      <Button variant="critical" className="mt-2" onClick={onRetry}>
        {messages.actions.retry}
      </Button>
    </section>
  );
}

/** The person lacks a permission. Different from empty and from an error, so it reads differently. */
export function DeniedState({
  what,
  permission,
  title,
}: {
  what: string;
  permission: string;
  /** Replaces the default heading when a spec words it differently. */
  title?: string;
}) {
  return (
    <section className={panel}>
      <LockIcon size={24} />
      <h2 className="text-md font-strong">{title ?? messages.states.deniedTitle(what)}</h2>
      <p className="max-w-[46ch] text-text-2">{messages.states.deniedBody(permission)}</p>
    </section>
  );
}
