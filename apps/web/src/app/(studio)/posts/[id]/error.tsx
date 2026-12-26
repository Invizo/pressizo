"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../../components/page-header";
import { blogText } from "../../../../lib/blog-text";

export default function PostError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={blogText.title} />
      <ErrorState
        what="the post"
        reason="The post could not be read from the database. Try again; your last autosave is kept."
        onRetry={reset}
      />
    </>
  );
}
