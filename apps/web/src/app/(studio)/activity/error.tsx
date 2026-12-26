"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { activityText } from "../../../lib/activity-text";

export default function ActivityError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={activityText.title} />
      <ErrorState what="activity log" reason={activityText.loadFailed} onRetry={reset} />
    </>
  );
}
