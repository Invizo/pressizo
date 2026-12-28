"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { composeText as t } from "../../lib/compose-text";

export type SaveState =
  | { kind: "none" | "saving" }
  | { kind: "saved"; at: Date | null }
  | { kind: "failed"; message: string }
  /** Somebody changed the draft after this page read it. */
  | { kind: "conflict" }
  /** The post was sent or deleted meanwhile. */
  | { kind: "gone"; exists: boolean };

const WAIT_MS = 1200;
/** A browser takes no larger request from a page that is being closed. */
const KEEPALIVE_BYTES = 60_000;

type Options = {
  csrfToken: string;
  id: string | null;
  revision: string | null;
  /** What would be stored now, and whether it is worth a new draft. */
  body: unknown;
  worthKeeping: boolean;
};

type Answer = {
  ok: boolean;
  status: number;
  code?: string;
  message?: string;
  id?: string;
  revision?: string;
};

async function post(csrfToken: string, body: string): Promise<Answer> {
  try {
    const res = await fetch("/api/social/posts", {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
      body,
      credentials: "same-origin",
      keepalive: new Blob([body]).size < KEEPALIVE_BYTES,
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, string>;
    return {
      ok: res.ok,
      status: res.status,
      code: data.error,
      message: data.message,
      id: data.id,
      revision: data.revision,
    };
  } catch {
    return { ok: false, status: 0, message: t.noNetwork };
  }
}

/**
 * Stores the draft a moment after the last change, one request at a time. Every request names the state it started
 * from, so a change made in another window is never overwritten. A page that is left sends what is still open.
 */
export function useAutosave(options: Options) {
  const text = JSON.stringify(options.body);
  const latest = useRef({ ...options, text });
  latest.current = { ...options, text };
  const saved = useRef({ id: options.id, revision: options.revision, text: options.id ? text : "" });
  const running = useRef<Promise<string | null> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** No more requests by itself: the post is on its way, or a person has to choose first. */
  const stopped = useRef(false);
  const [id, setId] = useState(options.id);
  const [state, setState] = useState<SaveState>(options.id ? { kind: "saved", at: null } : { kind: "none" });
  const failed = useRef(false);

  const isOpen = () => {
    const now = latest.current;
    return now.text !== saved.current.text && (saved.current.id !== null || now.worthKeeping);
  };

  /** Stores everything that is open and answers with the id, or null when it could not. */
  const flush = useCallback((): Promise<string | null> => {
    clearTimeout(timer.current);
    running.current ??= (async () => {
      while (isOpen()) {
        const { csrfToken, text: sent } = latest.current;
        setState({ kind: "saving" });
        const { id: before, revision } = saved.current;
        const answer = await post(
          csrfToken,
          JSON.stringify({ ...(JSON.parse(sent) as object), id: before, ...(revision ? { revision } : {}) }),
        );
        failed.current = !answer.ok;
        if (!answer.ok) {
          if (answer.code === "conflict") {
            stopped.current = true;
            setState({ kind: "conflict" });
          } else if (answer.code === "not_draft" || (answer.status === 404 && before)) {
            stopped.current = true;
            setState({ kind: "gone", exists: answer.code === "not_draft" });
          } else setState({ kind: "failed", message: answer.message ?? t.failed });
          return null;
        }
        saved.current = { id: answer.id ?? before, revision: answer.revision ?? null, text: sent };
        if (answer.id && answer.id !== before) {
          setId(answer.id);
          window.history.replaceState(null, "", `/compose?post=${answer.id}`);
        }
        setState({ kind: "saved", at: new Date() });
      }
      return saved.current.id;
    })().finally(() => {
      running.current = null;
    });
    return running.current;
  }, []);

  useEffect(() => {
    if (stopped.current) return;
    clearTimeout(timer.current);
    if (!isOpen()) {
      // Typed and taken back again: the stored state is the present one.
      const { id: stored } = saved.current;
      if (!running.current)
        setState((s) =>
          s.kind === "saving" ? (stored ? { kind: "saved", at: null } : { kind: "none" }) : s,
        );
      return;
    }
    setState((s) => (s.kind === "failed" ? s : { kind: "saving" }));
    timer.current = setTimeout(() => void flush(), WAIT_MS);
  }, [text, flush]);

  useEffect(() => {
    const send = () => {
      // A request that is under way carries an older text, and its answer will not be read any more.
      if (!stopped.current && !running.current && isOpen()) void flush();
    };
    const onHide = () => document.visibilityState === "hidden" && send();
    const onLeave = (e: BeforeUnloadEvent) => {
      if (isOpen() && (failed.current || stopped.current)) e.preventDefault();
    };
    const onOnline = () => failed.current && send();
    // Back from the sent post: the browser may show this page as it was, with a draft that is none any more.
    const onShow = (e: PageTransitionEvent) => e.persisted && stopped.current && window.location.reload();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", send);
    window.addEventListener("beforeunload", onLeave);
    window.addEventListener("online", onOnline);
    window.addEventListener("pageshow", onShow);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", send);
      window.removeEventListener("beforeunload", onLeave);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pageshow", onShow);
      clearTimeout(timer.current);
      send();
    };
  }, [flush]);

  return {
    id,
    state,
    flush,
    revision: () => saved.current.revision,
    /** Goes on with a stored draft that this page did not start with, for a text that was kept while away. */
    adopt: (next: { id: string | null; revision: string | null }) => {
      saved.current = { ...next, text: "" };
      setId(next.id);
    },
    /** The post is sent, or the page is left on purpose. */
    stop: () => {
      clearTimeout(timer.current);
      stopped.current = true;
      saved.current.text = latest.current.text;
    },
    /** After a conflict: this page's version replaces the other one. */
    keepMine: () => {
      stopped.current = false;
      saved.current = { ...saved.current, revision: null, text: "" };
      return flush();
    },
    /** The stored post is out of reach, so what is written here becomes a new draft. */
    keepAsNew: () => {
      stopped.current = false;
      saved.current = { id: null, revision: null, text: "" };
      return flush();
    },
  };
}
