import type { ComponentProps } from "react";
import { cn } from "./cn";

export type ButtonVariant = "default" | "primary" | "critical" | "plain";

const base =
  "inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1 min-h-8 text-sm font-medium " +
  "whitespace-nowrap select-none no-underline touch:min-h-tap " +
  "transition-colors duration-(--motion-fast) motion-reduce:transition-none " +
  // Not opacity: the words stay readable, and the missing outline says it cannot be pressed.
  "disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-text-2 disabled:shadow-none " +
  // Blocked, but still pressable: the press explains what is missing.
  "aria-disabled:bg-surface-2 aria-disabled:text-text-2 aria-disabled:shadow-none";

const variants: Record<ButtonVariant, string> = {
  default: "bg-surface text-text shadow-control hover:bg-hover active:bg-pressed",
  primary: "bg-primary text-on-primary hover:bg-primary-hover active:brightness-90",
  critical: "bg-crit-fill text-white hover:brightness-90 active:brightness-75",
  plain: "bg-transparent text-link px-1 shadow-none hover:underline",
};

/** The classes of a Button, for a link that must look like one (an action that navigates). */
export function buttonClasses(variant: ButtonVariant = "default", className?: string): string {
  return cn(base, variants[variant], className);
}

export type ButtonProps = ComponentProps<"button"> & {
  variant?: ButtonVariant;
  /** "icon" makes a square button: it must also have an aria-label. */
  size?: "default" | "icon";
};

export function Button({
  variant = "default",
  size = "default",
  type = "button",
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(base, variants[variant], size === "icon" && "min-w-8 px-1 touch:min-w-tap", className)}
      {...props}
    />
  );
}

/** Class names for a link that should look like a button. */
export function buttonClass(variant: ButtonVariant = "default", className?: string) {
  return cn(base, variants[variant], className);
}
