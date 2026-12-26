import { cn } from "@studio/ui";
import Link from "next/link";
import { peopleText as t } from "../../lib/people-text";

const TABS = [
  { href: "/team", label: t.membersTab, permission: "workspace.members" },
  { href: "/team/roles", label: t.rolesTab, permission: "workspace.roles" },
] as const;

/** Members and Roles, the two parts of Team. Someone who may open only one of them needs no tabs. */
export function TeamTabs({
  current,
  permissions,
}: {
  current: (typeof TABS)[number]["href"];
  permissions: readonly string[];
}) {
  const tabs = TABS.filter((tab) => permissions.includes(tab.permission));
  if (tabs.length < 2) return null;
  return (
    <nav aria-label={t.tabsLabel} className="mb-4 flex gap-4 border-b border-border">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.href === current ? "page" : undefined}
          className={cn(
            "-mb-px inline-flex min-h-9 items-center justify-center border-b-2 px-1 text-sm font-medium no-underline touch:min-h-tap touch:min-w-tap",
            tab.href === current
              ? "border-primary text-text"
              : "border-transparent text-text-2 hover:border-border-strong hover:text-text",
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
