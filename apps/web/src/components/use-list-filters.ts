"use client";

import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useState, useTransition } from "react";
import { useAppChoice } from "./shell/app-choice";

const TYPING_PAUSE_MS = 300;

/**
 * The filters of a list that live in its address: each applies as soon as it changes, the search after a short pause.
 * `hrefOf` must be the same function on every render.
 */
export function useListFilters<Shown extends { q: string; app: string }>(
  shown: Shown,
  hrefOf: (shown: Shown) => string,
) {
  const router = useRouter();
  const appChoice = useAppChoice();
  const [pending, start] = useTransition();
  const [chosen, choose] = useOptimistic(shown);
  const [typed, setTyped] = useState(shown.q);
  const [seen, setSeen] = useState(shown.q);
  /** Searches on their way to the address. */
  const [sent, setSent] = useState<string[]>([]);
  if (seen !== shown.q) {
    setSeen(shown.q);
    const own = sent.indexOf(shown.q);
    setSent(own < 0 ? [] : sent.slice(own + 1));
    // The address changed by itself, for example with Back: the field follows. After a search of its own, the
    // field may already hold the next letters and keeps them.
    if (own < 0) setTyped(shown.q);
  }

  const go = (patch: Partial<Shown>) =>
    start(() => {
      const next = { ...chosen, q: typed.trim(), ...patch };
      choose(next);
      if (next.q !== shown.q) setSent((list) => [...list, next.q]);
      if (next.app !== chosen.app) appChoice.choose(next.app, hrefOf(next));
      else router.push(hrefOf(next), { scroll: false });
    });

  useEffect(() => {
    const q = typed.trim();
    if (q === shown.q) return;
    const timer = setTimeout(() => {
      setSent((list) => [...list, q]);
      start(() => router.replace(hrefOf({ ...shown, q }), { scroll: false }));
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed, shown, router, hrefOf]);

  return { pending, chosen, typed, setTyped, go };
}
