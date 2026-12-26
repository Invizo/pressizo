import type { SetupStep } from "@studio/networks/setup-steps";
import { useMemo, useSyncExternalStore } from "react";
import type { GuideView, SetupView } from "./accounts-manager";

/** What this browser remembers about a setup: which steps were ticked, and the kind of app. Never the values. */
export type Progress = { kind: string | null; ticks: Record<string, string[]> };

const EMPTY: Progress = { kind: null, ticks: {} };

/** Facebook and Instagram are one app, so they share one record. */
const keyOf = (guide: GuideView) => `studio-setup-${guide.callbacks.map((c) => c.network).join("-")}`;

const CHANGED = "studio-setup-progress";

function readRaw(guide: GuideView): string | null {
  try {
    return localStorage.getItem(keyOf(guide));
  } catch {
    return null;
  }
}

function parse(text: string | null): Progress {
  try {
    const raw = JSON.parse(text ?? "null") as Partial<Progress> | null;
    if (!raw || typeof raw.ticks !== "object" || raw.ticks === null) return EMPTY;
    const ticks = Object.fromEntries(
      Object.entries(raw.ticks).filter((e): e is [string, string[]] => Array.isArray(e[1])),
    );
    return { kind: typeof raw.kind === "string" ? raw.kind : null, ticks };
  } catch {
    return EMPTY;
  }
}

export const readProgress = (guide: GuideView): Progress => parse(readRaw(guide));

export function writeProgress(guide: GuideView, progress: Progress | null): void {
  try {
    if (progress) localStorage.setItem(keyOf(guide), JSON.stringify(progress));
    else localStorage.removeItem(keyOf(guide));
    window.dispatchEvent(new Event(CHANGED));
  } catch {
    // A browser that keeps nothing still shows the steps; the ticks last until the popup is closed.
  }
}

function subscribe(changed: () => void) {
  window.addEventListener(CHANGED, changed);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(CHANGED, changed);
    window.removeEventListener("storage", changed);
  };
}

/** The ticks as the page shows them, kept in step with the popup and with other tabs. The server knows none. */
export function useProgress(guide: GuideView): Progress {
  const raw = useSyncExternalStore(
    subscribe,
    () => readRaw(guide),
    () => null,
  );
  return useMemo(() => parse(raw), [raw]);
}

/** Two kinds of LinkedIn app are two apps, each with its own ticks. Adding Instagram stays in the same app. */
export const ticksKey = (guide: GuideView, kind: string | null) => (guide.choice?.saved && kind) || "app";

/** The kind to show first: what is saved, then what this browser had chosen, then `preferred`, then the first one. */
export function firstKind(
  guide: GuideView,
  setup: SetupView,
  progress: Progress,
  preferred?: string,
): string | null {
  const known = guide.choice?.options.map((o) => o.value) ?? [];
  const wanted = [setup.source === "none" ? null : setup.access, progress.kind, setup.access, preferred];
  return wanted.find((k): k is string => !!k && known.includes(k)) ?? known[0] ?? null;
}

/** True for a step that must have been done, because working values are saved for this app. */
export function provenBySave(
  step: SetupStep,
  guide: GuideView,
  setup: SetupView,
  kind: string | null,
): boolean {
  if (!setup.secretSaved && !setup.lockedByServer) return false;
  if (guide.choice?.saved && kind !== setup.access) return false;
  return !step.only || step.only === setup.access;
}

/** A step counts as done when saved values prove it or this browser has it ticked. Only saving finishes the last one. */
export function isStepDone(
  step: SetupStep,
  guide: GuideView,
  setup: SetupView,
  progress: Progress,
  kind: string | null,
): boolean {
  return (
    provenBySave(step, guide, setup, kind) ||
    (step.shows !== "values" && !!progress.ticks[ticksKey(guide, kind)]?.includes(step.id))
  );
}
