"use client";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  messages,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { allPages } from "../../lib/nav";

/** Cmd+K or Ctrl+K. For now it jumps to pages; posts and actions arrive with their own pages. */
export function Palette({
  open,
  onOpenChange,
  visibleHrefs,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  visibleHrefs: readonly string[];
}) {
  const router = useRouter();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title={messages.shell.searchOrJump}>
      <CommandInput placeholder={messages.shell.searchPlaceholder} aria-label={messages.shell.searchOrJump} />
      <CommandList>
        <CommandEmpty>{messages.shell.searchEmpty}</CommandEmpty>
        <CommandGroup heading={messages.shell.goTo}>
          {allPages()
            .filter((item) => visibleHrefs.includes(item.href))
            .map((item) => (
              <CommandItem
                key={item.href}
                value={item.label}
                onSelect={() => {
                  onOpenChange(false);
                  router.push(item.href);
                }}
              >
                <span>{item.label}</span>
                <span className="truncate text-xs text-text-2">{item.summary}</span>
              </CommandItem>
            ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
