import { cn } from "@studio/ui";
import type { ReactNode } from "react";

/** Something is wrong here, in words. */
export const RowAlert = ({ tone = "crit", children }: { tone?: "crit" | "warn"; children: ReactNode }) => (
  <p
    role="alert"
    className={cn(
      "rounded-md px-3 py-2 text-xs font-medium",
      tone === "crit" ? "bg-crit-bg text-crit" : "bg-warn-bg text-warn",
    )}
  >
    {children}
  </p>
);
