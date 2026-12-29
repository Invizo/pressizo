"use client";

import { toLocalInput } from "@studio/core/blog/time";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type WorkUse = {
  csrfToken: string;
  timeZone: string;
  /** The day it is for the team, "2027-01-15". */
  today: string;
  memberId: string;
  /** Creates projects and changes their states. */
  canManage: boolean;
  canFiles: boolean;
  canUpload: boolean;
  /** The apps a project can belong to. */
  apps: { slug: string; name: string }[];
};

const Work = createContext<WorkUse | null>(null);

export function WorkProvider({ use, children }: { use: WorkUse; children: ReactNode }) {
  const [today, setToday] = useState(use.today);
  // A page that stays open over night must not call yesterday today.
  useEffect(() => {
    const look = () => setToday(toLocalInput(new Date(), use.timeZone).slice(0, 10));
    const timer = setInterval(look, 60_000);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [use.timeZone]);
  const value = useMemo(() => ({ ...use, today }), [use, today]);
  return <Work.Provider value={value}>{children}</Work.Provider>;
}
export function useWork(): WorkUse {
  const use = useContext(Work);
  if (!use) throw new Error("useWork must be used inside WorkProvider");
  return use;
}
