"use client";

import { cn } from "@studio/ui";
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";
import { createPortal } from "react-dom";

const GAP = 6;
const EDGE = 8;

export type Box = { left: number; right: number; top: number; bottom: number };

/**
 * A small panel at a place in the text that never takes the focus from it. It follows the text while the page scrolls,
 * and stands on the other side where there is no room.
 */
export function Placed({
  at,
  prefer = "below",
  className,
  style,
  ...props
}: ComponentProps<"div"> & { at: () => Box | null; prefer?: "below" | "above" }) {
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; room: number } | null>(null);
  const find = useCallback(() => {
    const box = at();
    const el = panel.current;
    if (!box || !el) return setPlace(null);
    const { innerWidth: width, innerHeight: height } = window;
    const own = { width: el.offsetWidth, height: el.scrollHeight };
    const under = height - box.bottom - GAP - EDGE;
    const over = box.top - GAP - EDGE;
    const below =
      prefer === "below" ? under >= Math.min(own.height, 240) || under >= over : over < own.height;
    const room = below ? under : over;
    const next = {
      left: Math.max(EDGE, Math.min(box.left, width - own.width - EDGE)),
      top: below ? box.bottom + GAP : Math.max(EDGE, box.top - GAP - Math.min(own.height, room)),
      room,
    };
    setPlace((old) =>
      old && old.left === next.left && old.top === next.top && old.room === next.room ? old : next,
    );
  }, [at, prefer]);

  useLayoutEffect(find);
  useLayoutEffect(() => {
    window.addEventListener("scroll", find, true);
    window.addEventListener("resize", find);
    return () => {
      window.removeEventListener("scroll", find, true);
      window.removeEventListener("resize", find);
    };
  }, [find]);

  return createPortal(
    <div
      ref={panel}
      data-print-hide=""
      style={{
        ...style,
        left: place?.left ?? 0,
        top: place?.top ?? 0,
        maxHeight: place ? Math.min(place.room, 360) : 360,
        visibility: place ? "visible" : "hidden",
      }}
      className={cn("fixed z-50 rounded-lg bg-surface text-text shadow-pop", className)}
      {...props}
    />,
    document.body,
  );
}

const TOUCH = "(pointer: coarse), (max-width: 760px)";

/** Writing with a finger: a bar above the keyboard takes the place of what a pointer uses. */
export function useTouch(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(TOUCH);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => window.matchMedia(TOUCH).matches,
    () => false,
  );
}

/** How far the keyboard of a phone reaches into the page. Browsers lay it over the page without telling the layout. */
export function useKeyboardHeight(): number {
  return useSyncExternalStore(
    (changed) => {
      const view = window.visualViewport;
      view?.addEventListener("resize", changed);
      view?.addEventListener("scroll", changed);
      return () => {
        view?.removeEventListener("resize", changed);
        view?.removeEventListener("scroll", changed);
      };
    },
    () => {
      const view = window.visualViewport;
      return view ? Math.max(0, Math.round(window.innerHeight - view.offsetTop - view.height)) : 0;
    },
    () => 0,
  );
}
