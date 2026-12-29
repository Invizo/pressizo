"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** "changed": somebody else was faster, nothing was saved. "refused": what was written cannot be saved like this. */
export type Outcome = "saved" | "changed" | "refused";

/**
 * A field that saves itself: when it is left, a while after the last change, and when its page closes. Until then it
 * shows what is written and not what the server says.
 */
export function useDraft(
  saved: string,
  save: (next: string, was: string, closing: boolean) => Promise<Outcome>,
  wait: number,
) {
  const [draft, setDraft] = useState<string | null>(null);
  /** What somebody wrote while another one changed the same field. */
  const [mine, setMine] = useState<string | null>(null);
  const now = useRef({ draft, saved, save });
  now.current = { draft, saved, save };
  /** What the field said when somebody began to write. */
  const base = useRef(saved);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saving = useRef<Promise<unknown>>(Promise.resolve());

  const commit = useCallback((closing = false) => {
    clearTimeout(timer.current);
    const run = async () => {
      const sent = now.current.draft;
      if (sent === null) return;
      if (sent === base.current) return setDraft(null);
      const outcome = await now.current.save(sent, base.current, closing);
      if (outcome === "refused") return;
      if (outcome === "changed") setMine(sent);
      base.current = outcome === "saved" ? sent : now.current.saved;
      // Whoever wrote on meanwhile keeps their words, and they are saved next.
      setDraft((written) => (written === sent || outcome === "changed" ? null : written));
    };
    // One after the other, so a second save starts from what the first one left.
    saving.current = saving.current.then(run, run);
    return saving.current;
  }, []);

  const write = useCallback(
    (text: string) => {
      if (now.current.draft === null) base.current = now.current.saved;
      now.current.draft = text;
      setDraft(text);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void commit(), wait);
    },
    [commit, wait],
  );
  // A panel that closes takes its fields away without leaving them first.
  useEffect(() => () => void commit(true), [commit]);

  return {
    value: draft ?? saved,
    write,
    commit,
    mine,
    /** Puts back what was written, now on top of the newer one. */
    useMine: () => {
      if (mine !== null) write(mine);
      setMine(null);
    },
    dropMine: () => setMine(null),
  };
}
