import type { ReactNode } from "react";
import { planText as t } from "../../lib/plan-text";

/** The name of a column and how many ideas it holds. */
export const ColumnHead = ({ id, count, children }: { id: string; count: number; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-2">
    <h3 id={id} className="text-sm font-strong text-text">
      {children}
    </h3>
    <span className="text-xs text-text-2">
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{t.count(count)}</span>
    </span>
  </div>
);

/** Adds an idea to the column it closes. */
export const AddIdea = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    className="inline-flex min-h-8 w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-text-2 px-3 text-sm text-text-2 hover:bg-hover hover:text-text active:bg-pressed focus-visible:outline-2 touch:min-h-tap"
  >
    <span aria-hidden="true">+</span>
    {t.addTo}
  </button>
);
