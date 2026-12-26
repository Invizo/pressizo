"use client";

import type { AiProviderId } from "@studio/core/ai/catalogue";
import {
  buttonClasses,
  CheckIcon,
  ChevronDownIcon,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@studio/ui";
import { useState } from "react";
import { aiText as t } from "../../lib/ai-text";
import { modelGroups } from "./model-list";
import type { AiChoice } from "./use-ai-choice";

/** One value per row for cmdk. A provider's id has no space. */
const rowOf = (provider: AiProviderId | null, model: string) => `${provider} ${model}`;

/** The model in use, and a menu of everything the person's own keys can use. */
export function ModelPicker({
  ai,
  modal = false,
}: {
  ai: AiChoice;
  /** Inside a dialog or a sheet. */
  modal?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const groups = open ? modelGroups(ai.connected, ai.lists, search) : [];

  function choose(provider: AiProviderId, model: string) {
    ai.pick(provider, model);
    setOpen(false);
  }

  return (
    <Popover
      modal={modal}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setSearch("");
        if (next) ai.load();
      }}
    >
      <PopoverTrigger
        className={buttonClasses("default", "max-w-full")}
        aria-label={ai.model ? t.modelButton(ai.model) : undefined}
      >
        <span className="truncate">{ai.model ?? t.chooseModel}</span>
        <ChevronDownIcon size={14} className="shrink-0" />
      </PopoverTrigger>
      <PopoverContent
        aria-label={t.chooseModel}
        className="w-[min(22rem,calc(100vw-1.5rem))]"
        onOpenAutoFocus={(event) => {
          // On a phone the keyboard would cover the list before anybody wants to search.
          if (!window.matchMedia?.("(pointer: coarse)").matches) return;
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
      >
        <Command
          label={t.modelSearch}
          shouldFilter={false}
          defaultValue={ai.model ? rowOf(ai.provider, ai.model) : undefined}
          className="flex min-h-0 flex-col"
        >
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder={t.modelSearch}
            className="text-sm -outline-offset-2 touch:text-base"
          />
          <CommandList className="max-h-72 min-h-0">
            {groups.length === 0 ? <CommandEmpty>{t.modelsNone}</CommandEmpty> : null}
            {groups.map((g) => (
              <CommandGroup key={g.provider} heading={g.name}>
                {g.models.map((id) => {
                  const chosen = g.provider === ai.provider && id === ai.model;
                  return (
                    <CommandItem
                      key={id}
                      value={rowOf(g.provider, id)}
                      onSelect={() => choose(g.provider, id)}
                    >
                      <span className="min-w-0 [overflow-wrap:anywhere]">{id}</span>
                      {chosen ? (
                        <>
                          <CheckIcon size={16} className="shrink-0" />
                          <span className="sr-only">{t.modelInUse}</span>
                        </>
                      ) : null}
                    </CommandItem>
                  );
                })}
                {g.typed ? (
                  <CommandItem
                    value={rowOf(g.provider, `typed ${g.typed}`)}
                    onSelect={() => choose(g.provider, g.typed!)}
                  >
                    <span className="min-w-0 [overflow-wrap:anywhere]">{t.useTyped(g.typed)}</span>
                  </CommandItem>
                ) : null}
                {g.loading ? <p className="px-2.5 py-1.5 text-text-2">{t.modelsLoading}</p> : null}
                {g.note ? <p className="px-2.5 py-1.5 text-xs text-text-2">{g.note}</p> : null}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
        <a
          href="/settings#ai"
          target="_blank"
          rel="noreferrer"
          className="flex min-h-9 items-center border-t border-border px-4 text-sm hover:bg-hover touch:min-h-tap"
        >
          {t.manageKeys}
        </a>
      </PopoverContent>
    </Popover>
  );
}
