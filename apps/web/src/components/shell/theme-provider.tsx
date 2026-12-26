"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  THEME_STORAGE_KEY,
  THEME_SYNC_KEY,
  parseThemePreference,
  resolveTheme,
  type ThemePreference,
} from "../../lib/theme";

const ThemeContext = createContext<{
  preference: ThemePreference;
  setPreference: (next: ThemePreference) => void;
} | null>(null);

function apply(preference: ThemePreference) {
  const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.setAttribute("data-theme", resolveTheme(preference, dark));
}

export function ThemeProvider({
  children,
  savedPreference,
  csrfToken,
}: {
  children: ReactNode;
  /** The choice saved on the member, if any. It wins over what this browser remembers. */
  savedPreference?: string | null;
  csrfToken?: string;
}) {
  // Null until this browser's choice is read: THEME_INIT_SCRIPT already set the right theme, and applying "system"
  // first flashed dark at everyone who chose light on a dark computer.
  const [chosen, setPreferenceState] = useState<ThemePreference | null>(null);
  const preference = chosen ?? "system";

  useEffect(() => {
    const local = localStorage.getItem(THEME_STORAGE_KEY);
    const lastSeen = localStorage.getItem(THEME_SYNC_KEY);
    // The member's saved choice wins on a browser that has none, or when it changed somewhere else
    // since this browser last looked. A choice made in this browser is saved right away, so it stays.
    const adopt = !!savedPreference && (!local || (lastSeen !== null && lastSeen !== savedPreference));
    if (adopt) localStorage.setItem(THEME_STORAGE_KEY, parseThemePreference(savedPreference));
    if (savedPreference) localStorage.setItem(THEME_SYNC_KEY, savedPreference);
    setPreferenceState(parseThemePreference(localStorage.getItem(THEME_STORAGE_KEY)));
  }, [savedPreference]);

  useEffect(() => {
    if (chosen === null) return;
    apply(chosen);
    if (chosen !== "system") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => apply("system");
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [chosen]);

  const setPreference = useCallback(
    (next: ThemePreference) => {
      localStorage.setItem(THEME_STORAGE_KEY, next);
      setPreferenceState(next);
      if (csrfToken) {
        localStorage.setItem(THEME_SYNC_KEY, next);
        // Saved on the member so the choice follows them to other browsers; this browser already has it.
        void fetch("/api/account/theme", {
          method: "POST",
          headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
          body: JSON.stringify({ theme: next }),
          credentials: "same-origin",
        }).catch(() => undefined);
      }
    },
    [csrfToken],
  );

  const value = useMemo(() => ({ preference, setPreference }), [preference, setPreference]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside ThemeProvider");
  return ctx;
}
