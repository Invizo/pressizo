import type { ComponentProps } from "react";
import { cn } from "./cn";

export const controlClass =
  "w-full min-h-8 rounded-md border border-input-border bg-surface px-3 py-1 text-sm text-text " +
  "placeholder:text-text-2 hover:border-text-2 touch:min-h-tap touch:text-base " +
  "disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-text-2 " +
  "aria-[invalid=true]:border-crit aria-[invalid=true]:border-2";

/** A native `<select>` that looks like `Select`: same field, same arrow. The arrow itself is in base.css. */
export const selectClass = `${controlClass} select-arrow pr-9`;

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(controlClass, className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(controlClass, "min-h-20 resize-y", className)} {...props} />;
}
