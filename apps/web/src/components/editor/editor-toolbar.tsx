"use client";

import { cn } from "@studio/ui";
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
    if (e.key === "Enter" && target instanceof HTMLButtonElement && target.dataset.action) {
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
      {items.map((item, i) => (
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
          onClick={() => onAction(item.id)}
          className={button}
        >
          {item.face}
        </button>
      ))}
    </div>
  );
}

/** The frame that makes a toolbar and its text one control. */
export const editorFrame = "rounded-md border border-input-border bg-surface";
export const editorBar = "border-b border-border p-1";
