"use client";

import {
  AccountsIcon,
  ActivityIcon,
  CalendarIcon,
  CategoriesIcon,
  ChevronDownIcon,
  CodeIcon,
  ComposeIcon,
  DocsIcon,
  FilesIcon,
  HomeIcon,
  PeopleIcon,
  PlanIcon,
  PlugIcon,
  PostsIcon,
  PromptIcon,
  QueueIcon,
  SettingsIcon,
  SocialPostsIcon,
  TasksIcon,
  Tooltip,
  cn,
} from "@studio/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useState, type ReactNode } from "react";
import { NAV_GROUPS, currentNavItem, type NavIcon } from "../../lib/nav";

const CLOSED_KEY = "studio-nav-closed";

const ICONS: Record<NavIcon, (p: { size?: number }) => ReactNode> = {
  home: HomeIcon,
  tasks: TasksIcon,
  docs: DocsIcon,
  posts: PostsIcon,
  social: SocialPostsIcon,
  files: FilesIcon,
  categories: CategoriesIcon,
  compose: ComposeIcon,
  calendar: CalendarIcon,
  queue: QueueIcon,
  plan: PlanIcon,
  accounts: AccountsIcon,
  integrations: PlugIcon,
  api: CodeIcon,
  tools: PromptIcon,
  team: PeopleIcon,
  activity: ActivityIcon,
  settings: SettingsIcon,
};

/** The groups this browser has folded away. Anything unreadable in storage counts as "none". */
function readClosed(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/**
 * The grouped page list. A group folds away with its heading, but the page you are on always stays listed.
 * Collapsed to a rail, every page keeps its icon, its accessible name and the current marker.
 */
export function NavList({
  collapsed = false,
  onNavigate,
  visibleHrefs,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
  visibleHrefs: readonly string[];
}) {
  const pathname = usePathname();
  const current = currentNavItem(pathname);
  const uid = useId();
  const [closed, setClosed] = useState<string[]>([]);

  useEffect(() => {
    setClosed(readClosed());
  }, []);

  function toggle(label: string) {
    const next = closed.includes(label) ? closed.filter((l) => l !== label) : [...closed, label];
    setClosed(next);
    localStorage.setItem(CLOSED_KEY, JSON.stringify(next));
  }

  return (
    <div className="grid gap-1">
      {NAV_GROUPS.map((group, index) => {
        const allowed = group.items.filter((i) => visibleHrefs.includes(i.href));
        if (allowed.length === 0) return null;
        const open = collapsed || !group.label || !closed.includes(group.label);
        const items = open ? allowed : allowed.filter((i) => i.href === current?.href);
        const headingId = `${uid}-group-${index}`;
        const listId = `${uid}-list-${index}`;
        const { label } = group;
        return (
          <div key={label ?? "top"} className={cn(label && collapsed && "mt-2 border-t border-border pt-2")}>
            {label && collapsed ? (
              <p id={headingId} className="sr-only">
                {label}
              </p>
            ) : null}
            {label && !collapsed ? (
              <button
                type="button"
                id={headingId}
                aria-expanded={open}
                aria-controls={listId}
                onClick={() => toggle(label)}
                className="mt-2 flex min-h-8 w-full items-center gap-2 rounded-md px-3 text-xs font-medium text-text-2 hover:text-text touch:min-h-tap"
              >
                <span aria-hidden="true" className="size-1.5 flex-none rounded-[2px] bg-primary" />
                <span className="flex-1 text-left">{label}</span>
                <ChevronDownIcon
                  size={14}
                  className={cn(
                    "transition-transform duration-(--motion-fast) motion-reduce:transition-none",
                    !open && "-rotate-90",
                  )}
                />
              </button>
            ) : null}
            <ul
              id={listId}
              aria-labelledby={label ? headingId : undefined}
              className="m-0 grid list-none gap-0.5 p-0"
            >
              {items.map((item) => {
                const isCurrent = current?.href === item.href;
                const Icon = ICONS[item.icon];
                const link = (
                  <Link
                    href={item.href}
                    aria-current={isCurrent ? "page" : undefined}
                    onClick={onNavigate}
                    className={cn(
                      "flex min-h-9 items-center gap-3 rounded-md px-3 text-md no-underline touch:min-h-tap",
                      "transition-colors duration-(--motion-fast) motion-reduce:transition-none",
                      // The page you are on is bold and keeps its colour; the one under the pointer is only tinted.
                      isCurrent
                        ? "bg-nav-on font-strong text-text"
                        : "text-text-2 hover:bg-hover hover:text-text",
                      collapsed && "justify-center px-0",
                    )}
                  >
                    <span className={cn("flex-none", isCurrent && "text-primary")}>
                      <Icon size={18} />
                    </span>
                    <span className={collapsed ? "sr-only" : "truncate"}>{item.label}</span>
                  </Link>
                );
                return (
                  <li key={item.href}>{collapsed ? <Tooltip content={item.label}>{link}</Tooltip> : link}</li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
