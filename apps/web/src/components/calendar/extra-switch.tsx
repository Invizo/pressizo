"use client";

import type { CalendarExtra } from "@studio/core/calendar/extras";
import { useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { calendarText as t } from "../../lib/calendar-text";

/** Shows or hides one kind beside the posts in the member's own Calendar, and says how many there are either way. */
export function ExtraSwitch({
  csrfToken,
  kind,
  on,
  count,
}: {
  csrfToken: string;
  kind: CalendarExtra;
  on: boolean;
  count: number;
}) {
  const router = useRouter();
  const { show } = useToast();
  const [, start] = useTransition();
  const [checked, setChecked] = useOptimistic(on);
  const save = (next: boolean) =>
    start(async () => {
      setChecked(next);
      const res = await fetch("/api/calendar/shown", {
        method: "PUT",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ kind, on: next }),
        credentials: "same-origin",
      }).catch(() => null);
      if (res?.ok) start(() => router.refresh());
      else show({ title: t.extraNotSaved, tone: "error", group: "calendar" });
    });
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-text-2 hover:text-text touch:min-h-tap">
      <input
        type="checkbox"
        className="size-4 flex-none accent-primary"
        checked={checked}
        onChange={(e) => save(e.target.checked)}
      />
      {t.extra[kind](count)}
    </label>
  );
}
