import * as RadixMenu from "@radix-ui/react-dropdown-menu";
import type { ComponentProps, ReactNode } from "react";
import { CheckIcon, ChevronRightIcon } from "../icons";
import { cn } from "./cn";

/** Non-modal on purpose: a modal menu hides the rest of the page from assistive tech while it still holds focusable controls, which accessibility checkers (rightly) flag. */
export function DropdownMenu(props: ComponentProps<typeof RadixMenu.Root>) {
  return <RadixMenu.Root modal={false} {...props} />;
}
export const DropdownMenuTrigger = RadixMenu.Trigger;
export const DropdownMenuRadioGroup = RadixMenu.RadioGroup;

const itemClass =
  "flex min-h-8 items-center gap-2 rounded-md px-2 py-1 text-sm text-text touch:min-h-tap " +
  "data-[highlighted]:bg-hover data-[disabled]:cursor-not-allowed data-[disabled]:text-text-2";

const panelClass =
  // A long menu scrolls inside the window instead of running out of it.
  "z-70 max-h-(--radix-dropdown-menu-content-available-height) min-w-48 overflow-y-auto rounded-lg bg-surface p-1 text-text shadow-pop";

export function DropdownMenuContent({ className, ...props }: ComponentProps<typeof RadixMenu.Content>) {
  return (
    <RadixMenu.Portal>
      <RadixMenu.Content sideOffset={6} align="end" className={cn(panelClass, className)} {...props} />
    </RadixMenu.Portal>
  );
}

export const DropdownMenuItem = ({ className, ...props }: ComponentProps<typeof RadixMenu.Item>) => (
  <RadixMenu.Item className={cn(itemClass, className)} {...props} />
);

/** A row that opens another menu beside it, for a group of choices that would make the menu too long. */
export function DropdownMenuSub({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <RadixMenu.Sub>
      <RadixMenu.SubTrigger
        className={cn(itemClass, "justify-between data-[state=open]:bg-hover", className)}
      >
        {label}
        <ChevronRightIcon size={16} className="text-text-2" />
      </RadixMenu.SubTrigger>
      <RadixMenu.Portal>
        <RadixMenu.SubContent sideOffset={4} alignOffset={-4} collisionPadding={8} className={panelClass}>
          {children}
        </RadixMenu.SubContent>
      </RadixMenu.Portal>
    </RadixMenu.Sub>
  );
}

export const DropdownMenuLabel = ({ className, ...props }: ComponentProps<typeof RadixMenu.Label>) => (
  <RadixMenu.Label className={cn("px-2 py-1 text-xs font-medium text-text-2", className)} {...props} />
);

export const DropdownMenuSeparator = ({
  className,
  ...props
}: ComponentProps<typeof RadixMenu.Separator>) => (
  <RadixMenu.Separator className={cn("my-1 h-px bg-border", className)} {...props} />
);

export function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: ComponentProps<typeof RadixMenu.RadioItem>) {
  return (
    <RadixMenu.RadioItem className={cn(itemClass, "justify-between", className)} {...props}>
      <span className="flex items-center gap-2">{children}</span>
      <RadixMenu.ItemIndicator>
        <CheckIcon />
      </RadixMenu.ItemIndicator>
    </RadixMenu.RadioItem>
  );
}
