"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { peopleText } from "../../../lib/people-text";

export default function TeamError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={peopleText.title} />
      <ErrorState what="team list" reason={peopleText.loadFailed} onRetry={reset} />
    </>
  );
}
