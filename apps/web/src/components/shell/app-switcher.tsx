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
  PlusIcon,
  SelectorIcon,
  cn,
  messages,
} from "@studio/ui";
import Link from "next/link";
import { useRef, useState } from "react";
import { markerColour, type ShellApp } from "../../lib/apps";
import type { ShellContext } from "../../lib/shell-context";
import { AddAppDialog } from "./add-app-dialog";
import { useAppChoice } from "./app-choice";

/** The radio group needs a value for "every app", which is empty elsewhere. */
const ALL_APPS = "all";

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
  addApp,
  csrfToken,
  collapsed = false,
  onNavigate,
}: {
  apps: ShellApp[];
  addApp: ShellContext["addApp"];
  csrfToken: string;
  collapsed?: boolean;
  /** Another page opens: the menu of a phone, where this stands too, has to close. */
  onNavigate?: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { app, choose } = useAppChoice();
  const current = apps.find((a) => a.slug === app);
  const name = current?.name ?? messages.shell.allApps;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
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
        <DropdownMenuContent
          align="start"
          className="w-64"
          // The dialog takes the focus; without this the closing menu pulls it back to its button.
          onCloseAutoFocus={(event) => {
            if (adding) event.preventDefault();
          }}
        >
          <DropdownMenuLabel>{messages.shell.showContentFor}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={current?.slug ?? ALL_APPS}
            onValueChange={(slug) => choose(slug === ALL_APPS ? "" : slug)}
          >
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
          {apps.length === 0 && addApp !== "by-name" ? (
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
          {addApp ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setAdding(true)}>
                <PlusIcon size={16} className="-mx-[3px] text-text-2" />
                {messages.shell.addApp}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {addApp ? (
        <AddAppDialog
          open={adding}
          onOpenChange={setAdding}
          byName={addApp === "by-name"}
          csrfToken={csrfToken}
          onAdded={(slug) => {
            if (apps.length > 0) return choose(slug);
            // The first one: its categories, its Blog and its key are set up there.
            choose(slug, "/integrations");
            onNavigate?.();
          }}
          onClosed={() => trigger.current?.focus()}
        />
      ) : null}
    </>
  );
}
