import { buttonClasses, ChevronLeftIcon, ChevronRightIcon } from "@studio/ui";
import Link from "next/link";

/** The foot of a list: which rows it shows, and the way to the pages before and after. */
export function ListPager({
  showing,
  label,
  previous,
  next,
}: {
  showing: string;
  label: string;
  /** Left out on the first page, like `next` on the last. */
  previous: { href: string; label: string } | null;
  next: { href: string; label: string } | null;
}) {
  const arrow = buttonClasses("default", "px-1! touch:min-w-tap");
  return (
    <div className="flex items-center justify-center gap-2 border-t border-border p-2">
      <p className="text-xs text-text-2" aria-live="polite">
        {showing}
      </p>
      {previous || next ? (
        <nav aria-label={label} className="flex gap-1">
          {previous ? (
            <Link href={previous.href} aria-label={previous.label} className={arrow}>
              <ChevronLeftIcon />
            </Link>
          ) : null}
          {next ? (
            <Link href={next.href} aria-label={next.label} className={arrow}>
              <ChevronRightIcon />
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
