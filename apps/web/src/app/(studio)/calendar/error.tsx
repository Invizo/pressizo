"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { calendarText } from "../../../lib/calendar-text";

export default function CalendarError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={calendarText.title} />
      <ErrorState what="the calendar" reason={calendarText.loadError} onRetry={reset} />
    </>
  );
}
