import { Logomark, cn } from "@studio/ui";

/** The mark and the name together. `nameClassName` hides the name, never the accessible text, where there is no room. */
export function Brand({ size = 28, nameClassName }: { size?: number; nameClassName?: string }) {
  return (
    <span className="inline-flex items-center gap-2.5 text-text">
      <Logomark size={size} className="flex-none" />
      <span
        className={cn("whitespace-nowrap font-display text-[17px] font-strong tracking-tight", nameClassName)}
      >
        Pressizo
      </span>
    </span>
  );
}
