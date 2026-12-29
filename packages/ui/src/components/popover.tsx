import * as RadixPopover from "@radix-ui/react-popover";
import type { ComponentProps } from "react";
import { cn } from "./cn";

/** Set `modal` inside a dialog or a sheet: only then can the content be scrolled there. */
export const Popover = RadixPopover.Root;
export const PopoverTrigger = RadixPopover.Trigger;
/** Where the panel stands when nothing in particular opens it. */
export const PopoverAnchor = RadixPopover.Anchor;

/** A small panel at its trigger, for more than a menu can hold, such as a search field. Name it with `aria-label`. */
export function PopoverContent({
  className,
  ...props
}: ComponentProps<typeof RadixPopover.Content> & { "aria-label": string }) {
  return (
    <RadixPopover.Portal>
      <RadixPopover.Content
        sideOffset={6}
        align="start"
        collisionPadding={12}
        className={cn(
          "z-70 flex max-h-(--radix-popover-content-available-height) flex-col overflow-hidden rounded-lg bg-surface text-text shadow-pop",
          className,
        )}
        {...props}
      />
    </RadixPopover.Portal>
  );
}
