"use client";

import * as RadixDialog from "@radix-ui/react-dialog";
import { useRef, type ReactNode } from "react";
import { CloseIcon } from "../icons";
import { Button } from "./button";
import { cn } from "./cn";
import { openerOf, overlayClass } from "./overlay";

export const Sheet = RadixDialog.Root;
export const SheetTrigger = RadixDialog.Trigger;
export const SheetClose = RadixDialog.Close;

const sides = {
  left: "left-0 inset-y-0 w-[min(300px,85vw)] data-[state=open]:animate-[sheet-in-left_var(--motion-sheet)_ease-out]",
  right:
    "right-0 inset-y-0 w-[min(420px,100vw)] data-[state=open]:animate-[sheet-in-right_var(--motion-sheet)_ease-out]",
  /** A menu on a phone, where a thumb reaches it. */
  bottom:
    "inset-x-0 bottom-0 max-h-[75dvh] rounded-t-panel data-[state=open]:animate-[sheet-in-bottom_var(--motion-sheet)_ease-out]",
};

/**
 * A panel that slides in from an edge. Escape closes it and focus returns to what opened it, with or without a
 * SheetTrigger; the page behind is inert while it is open.
 */
export function SheetContent({
  title,
  side = "left",
  children,
  hideTitle = false,
  onEscapeKeyDown,
  onOpenAutoFocus,
  onCloseAutoFocus,
}: {
  title: string;
  side?: keyof typeof sides;
  children: ReactNode;
  hideTitle?: boolean;
  /** Called before Escape closes the sheet; `preventDefault()` keeps it open. */
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  /** Called when the sheet opens; `preventDefault()` keeps the focus where it is, so the caller can place it. */
  onOpenAutoFocus?: (event: Event) => void;
  /** Called when the sheet has closed; `preventDefault()` keeps the focus from the opener, so the caller can place it. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const opener = useRef<Element | null>(null);
  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay className={overlayClass} />
      <RadixDialog.Content
        aria-describedby={undefined}
        onEscapeKeyDown={onEscapeKeyDown}
        onOpenAutoFocus={(event) => {
          opener.current = openerOf(document.activeElement);
          onOpenAutoFocus?.(event);
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          const back = opener.current;
          if (event.defaultPrevented || !(back instanceof HTMLElement)) return;
          if (!back.isConnected || back === document.body) return;
          event.preventDefault();
          back.focus();
        }}
        className={cn(
          "fixed z-60 flex flex-col bg-nav text-text shadow-pop motion-reduce:animate-none",
          sides[side],
        )}
      >
        <div
          className={cn(
            "flex items-center justify-between gap-2 border-b border-border p-2",
            hideTitle && "justify-end",
          )}
        >
          <RadixDialog.Title className={hideTitle ? "sr-only" : "px-2 text-md font-strong"}>
            {title}
          </RadixDialog.Title>
          <RadixDialog.Close asChild>
            <Button variant="plain" size="icon" aria-label={`Close ${title.toLowerCase()}`}>
              <CloseIcon />
            </Button>
          </RadixDialog.Close>
        </div>
        <div className="flex-1 overflow-auto">{children}</div>
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}
