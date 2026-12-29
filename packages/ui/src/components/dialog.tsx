"use client";

import * as RadixDialog from "@radix-ui/react-dialog";
import { useRef, type ReactNode } from "react";
import { CloseIcon } from "../icons";
import { Button } from "./button";
import { cn } from "./cn";
import { openerOf, overlayClass } from "./overlay";

export const Dialog = RadixDialog.Root;
export const DialogTrigger = RadixDialog.Trigger;
export const DialogClose = RadixDialog.Close;

export type DialogContentProps = {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** `wide` is for a guide with settings to read side by side, not for a question. */
  size?: "default" | "wide";
  /** Called when the dialog has closed; `preventDefault()` keeps the focus from the trigger, so the caller can place it. */
  onCloseAutoFocus?: (event: Event) => void;
};

/**
 * A modal dialog. Escape closes it and focus returns to what opened it, with or without a DialogTrigger. A field with
 * `data-first` has the focus when it opens, so a search can be typed right away.
 */
export function DialogContent({
  title,
  description,
  children,
  footer,
  size = "default",
  onCloseAutoFocus,
}: DialogContentProps) {
  const opener = useRef<Element | null>(null);
  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay className={overlayClass} />
      <RadixDialog.Content
        {...(description ? {} : { "aria-describedby": undefined })}
        onOpenAutoFocus={(event) => {
          opener.current = openerOf(document.activeElement);
          // The keyboard of a phone would cover what stands below the field.
          if (window.matchMedia("(pointer: coarse)").matches) return;
          const first = (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-first]");
          if (!first) return;
          event.preventDefault();
          first.focus();
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          // Radix knows only its own trigger and drops the focus without one.
          const back = opener.current;
          if (event.defaultPrevented || !(back instanceof HTMLElement)) return;
          if (!back.isConnected || back === document.body) return;
          event.preventDefault();
          back.focus();
        }}
        className={cn(
          // The wide one grows and shrinks as its steps open, so it hangs from the top and its heading stays in place.
          size === "wide"
            ? "top-6 w-[min(620px,calc(100vw-2rem))]"
            : "top-1/2 w-[min(460px,calc(100vw-2rem))] -translate-y-1/2",
          "fixed left-1/2 z-60 flex max-h-[calc(100dvh-3rem)] -translate-x-1/2 flex-col rounded-lg bg-surface text-text shadow-pop",
        )}
      >
        <div className="flex items-start justify-between gap-2 pl-4 pr-2 pt-2">
          <RadixDialog.Title className="py-1.5 text-md font-strong [overflow-wrap:anywhere]">
            {title}
          </RadixDialog.Title>
          <RadixDialog.Close asChild>
            <Button variant="plain" size="icon" aria-label="Close dialog">
              <CloseIcon />
            </Button>
          </RadixDialog.Close>
        </div>
        <div className="grid gap-3 overflow-auto px-4 pb-4 pt-1">
          {description ? (
            <RadixDialog.Description className="text-text-2">{description}</RadixDialog.Description>
          ) : null}
          {children}
        </div>
        {footer ? (
          <div className="flex flex-wrap justify-end gap-2 border-t border-border px-4 py-3">{footer}</div>
        ) : null}
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}
