"use client";

import { cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@studio/ui";
import { useRef, useState, type ReactNode } from "react";

export type ToolbarItem = {
  id: string;
  /** The full name, read by screen readers and shown as the tooltip. */
  label: string;
  face: ReactNode;
  disabled?: boolean;
  /** For buttons that are on or off. Leave out for ones that only do something. */
  pressed?: boolean;
  /** For a button that opens a panel. */
  expanded?: boolean;
  /** The keys that do the same: as the tooltip shows them, and as `aria-keyshortcuts` wants them. */
  shortcut?: [string, string] | undefined;
  /** Makes the button open a menu; `onAction` then gets the id of the chosen entry, once the menu has closed. */
  menu?: { id: string; label: string; disabled?: boolean }[] | undefined;
};

const button =
  "inline-flex min-h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-sm text-text " +
  "hover:bg-hover active:bg-pressed aria-pressed:bg-pressed aria-expanded:bg-pressed " +
  "disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent touch:min-h-tap touch:min-w-tap";

/**
 * The bar of buttons above a text editor. One tab stop for the whole bar: Left and Right (and Home, End) move
 * between buttons, Tab leaves it.
 */
export function EditorToolbar({
  label,
  items,
  onAction,
  className,
}: {
  label: string;
  items: ToolbarItem[];
  onAction: (id: string) => void;
  className?: string;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const chosen = useRef<string | null>(null);
  // A disabled button cannot take focus, so the tab stop moves to the nearest one that can.
  const usable = (i: number) => !!items[i] && !items[i].disabled;
  const stop = usable(current)
    ? current
    : Math.max(
        0,
        items.findIndex((x) => !x.disabled),
      );

  function focusAt(from: number, step: 1 | -1) {
    for (let n = 0, i = from; n < items.length; n++, i += step) {
      const at = (i + items.length) % items.length;
      if (!usable(at)) continue;
      setCurrent(at);
      bar.current?.querySelectorAll<HTMLButtonElement>("button[data-action]")[at]?.focus();
      return;
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    // Enter clicks a button on key down, and the key press that follows would land in the text the action just
    // focused (adding a line). Run the action here and cancel the key press instead.
    const target = e.target as HTMLElement;
    // Keys pressed in an open menu belong to the menu.
    if (!bar.current?.contains(target)) return;
    if (
      e.key === "Enter" &&
      target instanceof HTMLButtonElement &&
      target.dataset.action &&
      !target.ariaHasPopup
    ) {
      e.preventDefault();
      if (!target.disabled) onAction(target.dataset.action);
      return;
    }
    if (e.key === "ArrowRight") focusAt(stop + 1, 1);
    else if (e.key === "ArrowLeft") focusAt(stop - 1, -1);
    else if (e.key === "Home") focusAt(0, 1);
    else if (e.key === "End") focusAt(items.length - 1, -1);
    else return;
    e.preventDefault();
  }

  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label={label}
      aria-orientation="horizontal"
      className={cn("flex flex-wrap items-center gap-0.5", className)}
      onKeyDown={onKeyDown}
    >
      {items.map((item, i) => {
        const face = (
          <button
            key={item.id}
            type="button"
            data-action={item.id}
            disabled={item.disabled}
            aria-label={item.label}
            title={item.shortcut ? `${item.label} (${item.shortcut[0]})` : item.label}
            aria-keyshortcuts={item.shortcut?.[1]}
            aria-pressed={item.pressed}
            aria-expanded={item.expanded}
            tabIndex={i === stop ? 0 : -1}
            onFocus={() => setCurrent(i)}
            onClick={item.menu ? undefined : () => onAction(item.id)}
            className={button}
          >
            {item.face}
          </button>
        );
        if (!item.menu) return face;
        return (
          <DropdownMenu key={item.id}>
            <DropdownMenuTrigger asChild>{face}</DropdownMenuTrigger>
            <DropdownMenuContent
              onCloseAutoFocus={(e) => {
                if (!chosen.current) return;
                // The action puts the focus where it belongs, so the menu does not take it back to the button.
                e.preventDefault();
                onAction(chosen.current);
                chosen.current = null;
              }}
            >
              {item.menu.map((entry) => (
                <DropdownMenuItem
                  key={entry.id}
                  disabled={entry.disabled ?? false}
                  onSelect={() => {
                    chosen.current = entry.id;
                  }}
                >
                  {entry.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      })}
    </div>
  );
}

/** The frame that makes a toolbar and its text one control. */
export const editorFrame = "rounded-md border border-input-border bg-surface";
export const editorBar = "border-b border-border p-1";
