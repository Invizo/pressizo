"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";

/** The address of this page with one of its words changed. */
export function addressWith(change: Record<string, string | null>): string {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(change))
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  return `${url.pathname}${url.search}`;
}

/** The task whose panel is open stands in the address, so a link opens it and Back closes it. */
export function useOpenTask() {
  const id = useSearchParams().get("task");
  /** Opened from this page, so the page without the panel is one step back. */
  const stepped = useRef(false);
  useEffect(() => {
    if (!id) stepped.current = false;
  }, [id]);

  const open = useCallback((task: string) => {
    if (new URL(window.location.href).searchParams.has("task"))
      window.history.replaceState(null, "", addressWith({ task }));
    else {
      window.history.pushState(null, "", addressWith({ task }));
      stepped.current = true;
    }
  }, []);
  const close = useCallback(() => {
    if (!new URL(window.location.href).searchParams.has("task")) return;
    if (stepped.current) window.history.back();
    else window.history.replaceState(null, "", addressWith({ task: null }));
    stepped.current = false;
  }, []);
  return { id, open, close };
}
