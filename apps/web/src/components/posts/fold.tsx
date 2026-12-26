"use client";

import { ChevronDownIcon } from "@studio/ui";
import type { ReactNode } from "react";

type Props = {
  title: string;
  testId: string;
  onOpen?: () => void;
  children: ReactNode;
};

/** A settings card that stays closed until the member opens it. Never for fields that saving needs. */
export function Fold({ title, testId, onOpen, children }: Props) {
  return (
    <details
      className="group min-w-0 rounded-lg bg-surface shadow-card"
      data-testid={testId}
      onToggle={(e) => {
        if (e.target === e.currentTarget && e.currentTarget.open) onOpen?.();
      }}
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-lg px-4 hover:bg-hover active:bg-pressed [&::-webkit-details-marker]:hidden">
        <h2 className="flex-1 text-md font-strong">{title}</h2>
        <ChevronDownIcon
          size={18}
          className="flex-none text-text-2 transition-transform duration-(--motion-fast) group-open:rotate-180"
        />
      </summary>
      <div className="grid gap-3 px-4 pb-4">{children}</div>
    </details>
  );
}
