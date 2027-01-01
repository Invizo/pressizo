import { cn } from "@studio/ui";
import Link from "next/link";

/** The states of a list as links above its table. Each has an address, so a tab can be shared and Back returns to it. */
export function StatusTabs({
  label,
  tabs,
}: {
  label: string;
  tabs: readonly { href: string; label: string; current: boolean; count?: number }[];
}) {
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto border-b border-border p-2">
      {tabs.map((tab) => (
        <Link
          key={tab.label}
          href={tab.href}
          scroll={false}
          aria-current={tab.current ? "page" : undefined}
          className={cn(
            "inline-flex min-h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium no-underline touch:min-h-tap",
            tab.current ? "bg-pressed text-text" : "text-text-2 hover:bg-hover hover:text-text",
          )}
        >
          {tab.label}
          {tab.count === undefined ? null : <span className="tabular-nums">{tab.count}</span>}
        </Link>
      ))}
    </nav>
  );
}
