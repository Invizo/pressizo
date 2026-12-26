"use client";

import { HOLDINGS, type Holding } from "@studio/core/apps/holdings";
import { Button, Dialog, DialogClose, DialogContent, DialogTrigger, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { integrationsText as t } from "../../lib/integrations-text";
import { Alert } from "./alert";
import { send } from "./send";

const isHolding = (value: unknown): value is Holding =>
  typeof value === "object" &&
  value !== null &&
  HOLDINGS.includes((value as Holding).kind) &&
  typeof (value as Holding).count === "number";

/** Takes an app out that holds nothing. For any other app the same button says what it still holds. */
export function RemoveApp({
  app,
  holds,
  csrfToken,
}: {
  app: { slug: string; name: string };
  holds: readonly Holding[];
  csrfToken: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What the server found when this page was out of date. */
  const [found, setFound] = useState<readonly Holding[] | null>(null);
  const kept = found ?? holds;

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setError(null);
      setFound(null);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    const result = await send(`/api/apps/${app.slug}`, csrfToken, undefined, "DELETE");
    setBusy(false);
    if (result.ok) {
      setOpen(false);
      toast.show({ title: t.appRemoved(app.name), tone: "success" });
      router.refresh();
      return;
    }
    const now = Array.isArray(result.data?.holds) ? result.data.holds.filter(isHolding) : [];
    if (now.length > 0) setFound(now);
    else setError(result.message ?? t.failed);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button aria-label={t.removeAppLabel(app.name)}>{t.removeApp}</Button>
      </DialogTrigger>
      {kept.length > 0 ? (
        <DialogContent
          title={t.keptTitle(app.name)}
          description={t.keptBody}
          footer={
            <DialogClose asChild>
              <Button variant="primary">{t.keepApp(app.name)}</Button>
            </DialogClose>
          }
        >
          <ul className="m-0 grid list-none divide-y divide-border rounded-md border border-border p-0">
            {kept.map(({ kind, count }) => (
              <li key={kind} className="flex justify-between gap-3 px-3 py-2">
                <span>{t.holdings[kind]}</span>
                <span className="font-strong tabular-nums">{count}</span>
              </li>
            ))}
          </ul>
          <p className="text-text-2">{t.keptSwitches(app.name)}</p>
        </DialogContent>
      ) : (
        <DialogContent
          title={t.removeAppTitle(app.name)}
          description={t.removeAppBody(app.name)}
          footer={
            <>
              <DialogClose asChild>
                <Button>{t.cancel}</Button>
              </DialogClose>
              <Button variant="critical" onClick={remove} disabled={busy}>
                {busy ? t.removingApp : t.removeAppLabel(app.name)}
              </Button>
            </>
          }
        >
          <p className="text-text-2">{t.removeAppBack}</p>
          {error ? <Alert>{error}</Alert> : null}
        </DialogContent>
      )}
    </Dialog>
  );
}
