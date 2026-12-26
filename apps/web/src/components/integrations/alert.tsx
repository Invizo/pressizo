import type { ReactNode } from "react";

export function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-xs font-medium text-crit">
      {children}
    </p>
  );
}
