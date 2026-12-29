"use client";

import type { Found } from "@studio/core/search/search";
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
import { useEffect, useState } from "react";
import { allPages } from "../../lib/nav";

const t = messages.shell;
/** Long enough that a word typed at a normal speed asks once. */
const WAIT = 200;
type Answer = { words: string; found: Found[]; failed: boolean };

/** Cmd+K or Ctrl+K: jumps to a page, and finds docs and posts by their words. */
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
  const [typed, setTyped] = useState("");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const words = typed.trim();
  const asks = words.length >= 2;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // In a text these keys can be for a link. The text then took them.
      if (event.defaultPrevented) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (open) return;
    setTyped("");
    setAnswer(null);
  }, [open]);

  useEffect(() => {
    if (!open || !asks) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(words)}`, { signal: stop.signal });
        // Somebody who may open neither docs nor posts has nothing to find.
        const found = res.ok ? ((await res.json()) as { found: Found[] }).found : [];
        setAnswer({ words, found, failed: !res.ok && res.status !== 403 });
      } catch {
        if (!stop.signal.aborted) setAnswer({ words, found: [], failed: true });
      }
    }, WAIT);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [open, asks, words]);

  const waiting = asks && answer?.words !== words;
  const go = (href: string) => {
    onOpenChange(false);
    router.push(href);
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title={t.searchOrJump}>
      <CommandInput
        value={typed}
        onValueChange={setTyped}
        placeholder={t.searchPlaceholder}
        aria-label={t.searchOrJump}
      />
      <CommandList>
        {waiting ? null : <CommandEmpty>{t.searchEmpty}</CommandEmpty>}
        <CommandGroup heading={t.goTo}>
          {allPages()
            .filter((item) => visibleHrefs.includes(item.href))
            .map((item) => (
              <CommandItem key={item.href} value={item.label} onSelect={() => go(item.href)}>
                <span>{item.label}</span>
                <span className="truncate text-xs text-text-2">{item.summary}</span>
              </CommandItem>
            ))}
        </CommandGroup>
        {asks && answer && answer.found.length > 0 ? (
          <CommandGroup heading={t.found}>
            {answer.found.map((one) => (
              <CommandItem
                key={`${one.kind} ${one.id}`}
                value={`${one.title} ${one.id}`}
                // The server found it, perhaps by words that are not in its title.
                keywords={[words]}
                onSelect={() => go(one.href)}
              >
                <span className="grid">
                  <span className="truncate">{one.title}</span>
                  {one.excerpt ? <span className="truncate text-xs text-text-2">{one.excerpt}</span> : null}
                </span>
                <span className="flex-none text-xs text-text-2">{t.foundKinds[one.kind]}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
      </CommandList>
      <p role="status" className={waiting || answer?.failed ? "px-4 pb-3 text-sm text-text-2" : "sr-only"}>
        {waiting ? t.searching : asks && answer?.failed ? t.searchFailed : ""}
      </p>
    </CommandDialog>
  );
}
