import { cn } from "@studio/ui";
import Link from "next/link";
import { websiteText as t } from "../../lib/website-text";

const PARTS = [
  { href: "/api-and-mcp", label: t.toolsPart },
  { href: "/api-and-mcp/website", label: t.heading },
] as const;

/** The two parts of API & MCP: tools that act for a member, and websites that only read. */
export function ApiParts({ current }: { current: (typeof PARTS)[number]["href"] }) {
  return (
    <nav aria-label={t.partsLabel} className="mb-4 flex gap-4 border-b border-border">
      {PARTS.map(({ href, label }) => (
        <Link
          key={href}
          href={href}
          aria-current={href === current ? "page" : undefined}
          className={cn(
            "-mb-px inline-flex min-h-9 items-center justify-center border-b-2 px-1 text-sm font-medium no-underline touch:min-h-tap touch:min-w-tap",
            href === current ? "border-primary text-text" : "border-transparent text-text-2 hover:text-text",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
