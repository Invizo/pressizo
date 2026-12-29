"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiAnswer } from "../../lib/api-call";

const EVERY = 30_000;

/**
 * What the server says, read again every 30 seconds while the page is looked at, and when somebody comes back to it.
 * `patch` changes it at once. An answer that was asked for before a change does not undo the change.
 */
export function useLive<T>(initial: T, ask: () => Promise<ApiAnswer<T>>) {
  const [data, setData] = useState(initial);
  const [lost, setLost] = useState(false);
  const [gone, setGone] = useState(false);
  const turn = useRef(0);
  const latest = useRef(ask);
  latest.current = ask;

  const reload = useCallback(async () => {
    const mine = ++turn.current;
    const answer = await latest.current();
    if (mine !== turn.current) return;
    setLost(!answer.ok && answer.status === 0);
    setGone(!answer.ok && answer.status === 404);
    if (answer.ok) setData(answer.data);
  }, []);
  const patch = useCallback((change: (data: T) => T) => {
    turn.current++;
    setData(change);
  }, []);

  useEffect(() => {
    const look = () => {
      if (document.visibilityState === "visible") void reload();
    };
    const timer = setInterval(look, EVERY);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [reload]);
  return { data, lost, gone, reload, patch };
}
