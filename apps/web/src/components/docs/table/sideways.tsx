"use client";

import { cn } from "@studio/ui";
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";

/**
 * Something wider than its place. It fades out at the right while there is more: columns often end exactly where the
 * page does, and most computers hide the scroll bar.
 */
export function Sideways({
  children,
  className,
  boxRef,
}: {
  children: ReactNode;
  className?: string;
  boxRef?: Ref<HTMLDivElement>;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const [more, setMore] = useState(false);
  const look = useRef(() => {
    const it = box.current;
    if (it) setMore(it.scrollLeft + it.clientWidth < it.scrollWidth - 1);
  });
  useEffect(() => {
    if (!box.current) return;
    const sizes = new ResizeObserver(() => look.current());
    sizes.observe(box.current);
    return () => sizes.disconnect();
  }, []);
  // A new column makes the inside wider without changing the size of the box.
  useEffect(() => look.current());
  return (
    <div className="relative min-w-0">
      <div
        ref={(it) => {
          box.current = it;
          if (typeof boxRef === "function") boxRef(it);
          else if (boxRef) boxRef.current = it;
        }}
        // Words for screen readers stand absolutely in here, and must not make the page itself wider.
        className={cn("relative overflow-x-auto", className)}
        onScroll={() => look.current()}
      >
        {children}
      </div>
      {more ? (
        <div
          aria-hidden="true"
          data-print-hide=""
          className="pointer-events-none absolute inset-y-px right-0 z-3 w-8 bg-linear-to-l from-surface to-transparent"
        />
      ) : null}
    </div>
  );
}
