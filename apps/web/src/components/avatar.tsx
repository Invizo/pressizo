import { cn } from "@studio/ui";

/** Up to two letters for someone without a picture: first and last name, else the start of the address. */
export function initialsOf(name: string, email: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const picked = words.length > 1 ? [words[0]!, words.at(-1)!] : [words[0] ?? email];
  return picked.map((word) => [...word][0]!.toUpperCase()).join("");
}

/** A member's picture or initials. The name always stands beside it, so it says nothing to a screen reader. */
export function Avatar({
  name,
  email,
  src,
  size = 32,
  className,
}: {
  name: string;
  email: string;
  src: string | null;
  size?: number;
  className?: string;
}) {
  const shape = cn("flex-none rounded-full", className);
  return src ? (
    <img src={src} alt="" width={size} height={size} className={cn(shape, "object-cover")} />
  ) : (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
      className={cn(shape, "grid place-items-center bg-neutral-bg font-strong leading-none text-text")}
    >
      {initialsOf(name, email)}
    </span>
  );
}
