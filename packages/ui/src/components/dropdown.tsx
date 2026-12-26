import * as RadixMenu from "@radix-ui/react-dropdown-menu";
import type { ComponentProps } from "react";
import { CheckIcon } from "../icons";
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

export function DropdownMenuContent({ className, ...props }: ComponentProps<typeof RadixMenu.Content>) {
  return (
    <RadixMenu.Portal>
      <RadixMenu.Content
        sideOffset={6}
        align="end"
        className={cn(
          // A long menu scrolls inside the window instead of running out of it.
          "z-70 max-h-(--radix-dropdown-menu-content-available-height) min-w-48 overflow-y-auto rounded-lg bg-surface p-1 text-text shadow-pop",
          className,
        )}
        {...props}
      />
    </RadixMenu.Portal>
  );
}

export const DropdownMenuItem = ({ className, ...props }: ComponentProps<typeof RadixMenu.Item>) => (
  <RadixMenu.Item className={cn(itemClass, className)} {...props} />
);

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
