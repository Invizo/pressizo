"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../../components/page-header";
import { blogText } from "../../../../lib/blog-text";

export default function DraftsError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={blogText.drafts.title} />
      <ErrorState what="drafts" reason={blogText.loadError} onRetry={reset} />
    </>
  );
}
