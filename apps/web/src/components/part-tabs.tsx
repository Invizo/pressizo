import { cn } from "@studio/ui";
import Link from "next/link";

/** The parts of one page as links, so each has an address and Back returns to it. */
export function PartTabs({
  label,
  parts,
  current,
}: {
  label: string;
  parts: readonly { href: string; label: string }[];
  current: string;
}) {
  return (
    <nav aria-label={label} className="flex gap-4 border-b border-border">
      {parts.map((part) => (
        <Link
          key={part.href}
          href={part.href}
          aria-current={part.href === current ? "page" : undefined}
          className={cn(
            "-mb-px inline-flex min-h-9 items-center justify-center border-b-2 px-1 text-sm font-medium no-underline touch:min-h-tap touch:min-w-tap",
            part.href === current
              ? "border-primary text-text"
              : "border-transparent text-text-2 hover:text-text",
          )}
        >
          {part.label}
        </Link>
      ))}
    </nav>
  );
}
