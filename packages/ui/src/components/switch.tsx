import type { ComponentProps } from "react";
import { cn } from "./cn";

const track =
  "relative h-5 w-9 flex-none appearance-none rounded-full border border-input-border bg-surface-2 " +
  "transition-colors duration-(--motion-fast) hover:border-text-2 " +
  "checked:border-primary checked:bg-primary checked:hover:bg-primary-hover active:brightness-95 " +
  "disabled:cursor-not-allowed disabled:opacity-60 forced-colors:appearance-auto";

const thumb =
  "before:absolute before:left-[3px] before:top-1/2 before:size-3 before:-translate-y-1/2 before:rounded-full " +
  "before:bg-input-border before:transition-transform before:duration-(--motion-fast) " +
  "checked:before:translate-x-4 checked:before:bg-on-primary forced-colors:before:hidden";

/**
  Something that is on or off and saves the moment it changes. A choice that waits for a Save button stays a checkbox.
  It is a native checkbox underneath, so a label, the keyboard and form tools work as usual.
*/
export function Switch({ className, ...props }: Omit<ComponentProps<"input">, "type" | "role">) {
  return <input type="checkbox" role="switch" className={cn(track, thumb, className)} {...props} />;
}
