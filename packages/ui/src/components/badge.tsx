import type { ComponentProps } from "react";
import { cn } from "./cn";

export type BadgeTone = "neutral" | "ok" | "info" | "warn" | "crit";

const tones: Record<BadgeTone, string> = {
  neutral: "bg-neutral-bg text-text",
  ok: "bg-ok-bg text-ok",
  info: "bg-info-bg text-info",
  warn: "bg-warn-bg text-warn",
  crit: "bg-crit-bg text-crit",
};

/** A status label. The words carry the meaning; colour only reinforces it. */
export function Badge({
  tone = "neutral",
  className,
  ...props
}: ComponentProps<"span"> & { tone?: BadgeTone }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium",
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}
