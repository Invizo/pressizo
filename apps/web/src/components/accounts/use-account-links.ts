"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { accountsText as t } from "../../lib/accounts-text";
import { call } from "./api";
import { differences, flip, isEmpty, type Links } from "./links";

/**
 * The ticks of one account, saved as they change. The box moves at once; the saves go out one after the other, each
 * with everything that is ticked, so the last tick wins however slow the answers are. A refused save puts them back.
 */
export function useAccountLinks({
  accountId,
  links,
  csrfToken,
  onSaved,
}: {
  accountId: string;
  /** What the server said when the page was loaded. */
  links: Links;
  csrfToken: string;
  /** Called when nothing more is waiting, with the ticks that changed since the last call. */
  onSaved: (changed: string[], now: Links, undo: () => void) => void;
}) {
  const router = useRouter();
  /** What was ticked here and the loaded page does not know yet. */
  const [own, setOwn] = useState<Links | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastOne, setLastOne] = useState(false);
  const run = useRef<{ wanted: Links; saved: Links } | null>(null);

  // The page was loaded again, after a save here or because someone else changed the account: the server is right.
  const fromServer = JSON.stringify([[...links.apps].sort(), links.company]);
  const [seen, setSeen] = useState(fromServer);
  if (seen !== fromServer) {
    setSeen(fromServer);
    if (!saving) setOwn(null);
  }
  const shown = own ?? links;
  const latest = useRef(shown);
  useEffect(() => {
    latest.current = shown;
  });

  function toggle(keys: string[]) {
    const next = flip(run.current?.wanted ?? latest.current, keys);
    setError(null);
    setLastOne(isEmpty(next));
    if (isEmpty(next)) return;
    setOwn(next);
    if (run.current) run.current.wanted = next;
    else void save(latest.current, next);
  }

  async function save(before: Links, wanted: Links) {
    const job = (run.current = { wanted, saved: before });
    setSaving(true);
    while (differences(job.saved, job.wanted).length > 0) {
      const next = job.wanted;
      const result = await call("PATCH", `/api/accounts/${accountId}`, csrfToken, next);
      if (!result.ok) {
        setOwn(job.saved);
        setError(result.message ?? t.failed);
        break;
      }
      job.saved = next;
    }
    run.current = null;
    setSaving(false);
    const changed = differences(before, job.saved);
    if (changed.length === 0) return;
    onSaved(changed, job.saved, () => toggle(changed));
    router.refresh();
  }

  return { shown, toggle, error, setError, lastOne, forgetLastOne: () => setLastOne(false) };
}
