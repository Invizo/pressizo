"use client";

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  SelectorIcon,
  cn,
  messages,
} from "@studio/ui";
import Link from "next/link";
import { markerColour, type ShellApp } from "../../lib/apps";

export const ALL_APPS = "all";

function Marker({ slug }: { slug: string | null }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-2.5 flex-none rounded-sm"
      style={{ background: markerColour(slug) }}
    />
  );
}

export function AppSwitcher({
  apps,
  selected,
  onSelect,
  collapsed = false,
}: {
  apps: ShellApp[];
  selected: string;
  onSelect: (slug: string) => void;
  collapsed?: boolean;
}) {
  const current = apps.find((a) => a.slug === selected);
  const name = current?.name ?? messages.shell.allApps;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={messages.shell.appLabel(name)}
          className={
            collapsed
              ? "min-h-10 w-full justify-center"
              : "min-h-10 w-full justify-between gap-2 px-3 text-sm"
          }
        >
          <span className={cn("flex min-w-0 items-center gap-2", !collapsed && "flex-1")}>
            <Marker slug={current?.slug ?? null} />
            <span className={collapsed ? "sr-only" : "truncate"}>{name}</span>
          </span>
          {collapsed ? null : <SelectorIcon size={16} className="text-text-2" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>{messages.shell.showContentFor}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={selected} onValueChange={onSelect}>
          <DropdownMenuRadioItem value={ALL_APPS}>
            <Marker slug={null} />
            {messages.shell.allApps}
          </DropdownMenuRadioItem>
          {apps.map((a) => (
            <DropdownMenuRadioItem key={a.slug} value={a.slug}>
              <Marker slug={a.slug} />
              {a.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {apps.length === 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled className="h-auto whitespace-normal text-text-2">
              {messages.shell.noApps}
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/integrations" className="font-medium text-link no-underline">
                {messages.actions.openIntegrations}
              </Link>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
