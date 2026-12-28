"use client";

import { Button, ChevronDownIcon, Popover, PopoverContent, PopoverTrigger, cn } from "@studio/ui";
import { useState } from "react";
import { hasOwnColour, markerColour } from "../../lib/apps";
import { accountsText as t } from "../../lib/accounts-text";
import { COMPANY, hasLink, type Column, type Links } from "./links";
import { RowAlert } from "./row-alert";

/** The small square in the app's own colour, for the apps that have one. */
const AppMarker = ({ column }: { column: Column }) =>
  hasOwnColour(column.key) ? (
    <span
      aria-hidden="true"
      className="size-2.5 flex-none rounded-[3px]"
      style={{ background: markerColour(column.key) }}
    />
  ) : null;

/**
 * What an account posts for: the answer on a button, and a tick for every app behind it. A tick is saved as it is made,
 * so there is nothing to confirm and the panel stays open for the next one.
 */
export function PostsFor({
  id,
  account,
  network,
  columns,
  links,
  canCompany,
  lastOne,
  error,
  onToggle,
  onClose,
  className,
}: {
  id: string;
  account: string;
  network: string;
  columns: Column[];
  links: Links;
  canCompany: boolean;
  /** The member tried to take the last tick away. */
  lastOne: boolean;
  error: string | null;
  onToggle: (key: string) => void;
  onClose: () => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const linked = columns.filter((c) => hasLink(links, c.key));
  const [first, ...others] = linked;
  const change = (next: boolean) => {
    setOpen(next);
    if (!next) onClose();
  };
  const name = first?.name ?? t.postsForNothing;
  const more = others.length > 0 ? t.andMore(others.length) : null;
  return (
    <>
      <Popover open={open} onOpenChange={change}>
        <PopoverTrigger asChild>
          <Button
            aria-label={t.postsForButton(account, network, more ? `${name} ${more}` : name)}
            className={cn("max-w-full", className)}
          >
            {/* A long name gives way before the count does. */}
            <span className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
              <span className="flex-none font-normal text-text-2 @xl:hidden">{t.postsForColumn}</span>{" "}
              {first ? <AppMarker column={first} /> : null}
              <span className="truncate">{name}</span>{" "}
              {more ? <span className="flex-none">{more}</span> : null}
            </span>
            <ChevronDownIcon size={16} className="flex-none text-text-2" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={t.postsForTitle(account)}
          // The message about a saved tick lies above this panel and would take the first Escape for itself.
          onKeyDown={(event) => (event.key === "Escape" ? change(false) : undefined)}
          className="w-72 max-w-[calc(100vw-1.5rem)] p-1"
        >
          <p className="px-2 pb-1 pt-1.5 text-xs font-medium text-text-2 [overflow-wrap:anywhere]">
            {t.postsForTitle(account)}
          </p>
          <div className="overflow-y-auto">
            {columns.map((column) => (
              <label
                key={column.key}
                htmlFor={`${id}-${column.key}`}
                className={cn(
                  "flex min-h-9 items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors duration-(--motion-fast) hover:bg-hover touch:min-h-tap",
                  // The company is not one more app, so a line stands between them.
                  column.key === COMPANY &&
                    columns.length > 1 &&
                    "relative mt-2.5 before:absolute before:inset-x-2 before:-top-1.5 before:h-px before:bg-border",
                )}
              >
                <input
                  id={`${id}-${column.key}`}
                  type="checkbox"
                  className="size-4.5 flex-none touch:size-5"
                  aria-label={t.postsFor(account, network, column.inSentence)}
                  checked={hasLink(links, column.key)}
                  onChange={() => onToggle(column.key)}
                />
                <AppMarker column={column} />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {column.name}
                  {column.off ? <span className="block text-xs text-text-2">{t.socialOff}</span> : null}
                </span>
              </label>
            ))}
          </div>
          {lastOne || error ? (
            <div className="p-1">
              {error ? (
                <RowAlert>{error}</RowAlert>
              ) : (
                <RowAlert tone="warn">{t.lastLink(account, canCompany)}</RowAlert>
              )}
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
      {/* The panel was closed before the answer came. */}
      {error && !open ? (
        <div className="col-span-full">
          <RowAlert>{error}</RowAlert>
        </div>
      ) : null}
    </>
  );
}
