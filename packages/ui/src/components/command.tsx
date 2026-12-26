import * as RadixDialog from "@radix-ui/react-dialog";
import { Command as Cmdk } from "cmdk";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn";
import { overlayClass } from "./overlay";

/** The command palette: a dialog holding a searchable list. Opening it is up to the caller (Cmd+K or Ctrl+K). */
export function CommandDialog({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={overlayClass} />
        <RadixDialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[10vh] z-60 w-[min(600px,calc(100vw-1.5rem))] -translate-x-1/2 overflow-hidden rounded-lg bg-surface text-text shadow-pop"
        >
          <RadixDialog.Title className="sr-only">{title}</RadixDialog.Title>
          <Cmdk label={title}>{children}</Cmdk>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export const Command = Cmdk;

export const CommandInput = ({ className, ...props }: ComponentProps<typeof Cmdk.Input>) => (
  <Cmdk.Input
    className={cn(
      "min-h-11 w-full border-0 border-b border-border bg-transparent px-3 text-base text-text placeholder:text-text-2",
      className,
    )}
    {...props}
  />
);

export const CommandList = ({ className, ...props }: ComponentProps<typeof Cmdk.List>) => (
  <Cmdk.List className={cn("max-h-[50vh] overflow-auto p-1.5", className)} {...props} />
);

export const CommandEmpty = ({ className, ...props }: ComponentProps<typeof Cmdk.Empty>) => (
  <Cmdk.Empty className={cn("px-3 py-6 text-center text-text-2", className)} {...props} />
);

export const CommandGroup = ({ className, ...props }: ComponentProps<typeof Cmdk.Group>) => (
  <Cmdk.Group
    className={cn(
      "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-strong [&_[cmdk-group-heading]]:text-text-2",
      className,
    )}
    {...props}
  />
);

export const CommandItem = ({ className, ...props }: ComponentProps<typeof Cmdk.Item>) => (
  <Cmdk.Item
    className={cn(
      "flex min-h-9 items-center justify-between gap-3 rounded-md px-2.5 py-1.5 touch:min-h-tap data-[selected=true]:bg-pressed",
      className,
    )}
    {...props}
  />
);
