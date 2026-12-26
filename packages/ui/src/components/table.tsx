import type { ComponentProps } from "react";
import { cn } from "./cn";

/** Wide tables scroll inside this region, never the page. The region is focusable so the keyboard can scroll it. */
export function Table({ label, className, children, ...props }: ComponentProps<"table"> & { label: string }) {
  return (
    // relative: hidden labels in the cells are positioned and would otherwise widen the whole page.
    <div role="region" aria-label={label} tabIndex={0} className="relative overflow-x-auto">
      <table className={cn("w-full border-collapse text-sm", className)} {...props}>
        {children}
      </table>
    </div>
  );
}

export const TableHead = (props: ComponentProps<"thead">) => <thead {...props} />;
export const TableBody = ({ className, ...props }: ComponentProps<"tbody">) => (
  <tbody className={cn("[&_tr:last-child_td]:border-b-0", className)} {...props} />
);
export const TableRow = ({ className, ...props }: ComponentProps<"tr">) => (
  <tr className={cn("hover:bg-hover", className)} {...props} />
);
export const TableHeaderCell = ({ className, scope = "col", ...props }: ComponentProps<"th">) => (
  <th
    scope={scope}
    className={cn(
      "whitespace-nowrap border-b border-border bg-surface-2 px-3 py-1.5 text-left text-xs font-medium text-text-2",
      className,
    )}
    {...props}
  />
);
export const TableCell = ({ className, ...props }: ComponentProps<"td">) => (
  <td className={cn("border-b border-border px-3 py-2 align-middle", className)} {...props} />
);
