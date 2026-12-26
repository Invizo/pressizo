import { cn } from "@studio/ui";
import Link from "next/link";
import { backupText as t } from "../../lib/backup-text";

const PARTS = [
  { href: "/settings", label: t.account },
  { href: "/settings/backup/schedule", label: t.backup },
] as const;

/** Account and Backup, the two parts of Settings. Without the right to set the workspace up there is only one. */
export function SettingsParts({
  current,
  permissions,
}: {
  current: "account" | "backup";
  permissions: readonly string[];
}) {
  if (!permissions.includes("workspace.setup")) return null;
  const now = PARTS[current === "account" ? 0 : 1].href;
  return (
    <nav aria-label={t.partsLabel} className="mb-4 flex gap-4 border-b border-border">
      {PARTS.map(({ href, label }) => (
        <Link
          key={href}
          href={href}
          aria-current={href === now ? "page" : undefined}
          className={cn(
            "-mb-px inline-flex min-h-9 items-center justify-center border-b-2 px-1 text-sm font-medium no-underline touch:min-h-tap touch:min-w-tap",
            href === now ? "border-primary text-text" : "border-transparent text-text-2 hover:text-text",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
