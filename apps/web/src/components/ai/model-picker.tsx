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
  SearchIcon,
  cn,
} from "@studio/ui";
import { useState } from "react";
import { aiText as t } from "../../lib/ai-text";
import { modelGroups } from "./model-list";
import type { AiChoice } from "./use-ai-choice";

/** One value per row for cmdk. A provider's id has no space. */
const rowOf = (provider: AiProviderId | null, model: string) => `${provider} ${model}`;

/** The same quiet tint as in every other menu. */
const rowClass = "min-h-8! text-sm data-[selected=true]:bg-hover!";

/** The model in use, and a menu of everything the person's own keys can use. The team's model is only named. */
export function ModelPicker({
  ai,
  modal = false,
  quiet = false,
  note,
}: {
  ai: AiChoice;
  /** Inside a dialog or a sheet. */
  modal?: boolean;
  /** Inside a message field, where a second outlined box would compete with the field. */
  quiet?: boolean;
  /** What the chosen provider gets to read. */
  note?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const groups = open ? modelGroups(ai.connected, ai.lists, search) : [];

  function choose(provider: AiProviderId, model: string) {
    ai.pick(provider, model);
    setOpen(false);
  }

  if (ai.team)
    return (
      <span
        className={cn("min-w-0 truncate text-text-2", quiet ? "px-2.5 text-xs" : "text-sm")}
        title={note}
        data-testid="team-model"
      >
        {ai.model ? (
          <>
            {ai.model}
            <span className="sr-only">, {t.teamModel}</span>
          </>
        ) : null}
      </span>
    );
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
        className={
          quiet
            ? "inline-flex min-h-8 max-w-full items-center gap-1 rounded-panel px-2.5 text-xs text-text-2 hover:bg-hover hover:text-text data-[state=open]:bg-hover data-[state=open]:text-text touch:min-h-tap"
            : buttonClasses("default", "max-w-full")
        }
        aria-label={ai.model ? t.modelButton(ai.model) : undefined}
      >
        <span className="truncate">{ai.model ?? t.chooseModel}</span>
        <ChevronDownIcon size={14} className="shrink-0" />
      </PopoverTrigger>
      <PopoverContent
        aria-label={t.chooseModel}
        className="w-[min(18rem,calc(100vw-1.5rem))]"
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
          {/* The line below is the field's edge, so it shows the focus too. A box would stand out over the round corners. */}
          <div className="flex items-center gap-2 border-b border-border px-3 text-text-2 has-[input:focus-visible]:border-focus">
            <SearchIcon size={16} className="flex-none" />
            <CommandInput
              value={search}
              onValueChange={setSearch}
              placeholder={t.modelSearch}
              className="min-h-10! border-0! px-0! text-sm! outline-none! touch:min-h-tap! touch:text-base!"
            />
          </div>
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
                      className={rowClass}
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
                    className={rowClass}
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
          className={cn(
            "mx-1.5 flex min-h-8 flex-none items-center rounded-md px-2.5 text-sm text-text no-underline hover:bg-hover touch:min-h-tap",
            !note && "mb-1.5",
          )}
        >
          {t.manageKeys}
        </a>
        {note ? <p className="flex-none px-4 pb-3 pt-1.5 text-xs text-text-2">{note}</p> : null}
      </PopoverContent>
    </Popover>
  );
}
