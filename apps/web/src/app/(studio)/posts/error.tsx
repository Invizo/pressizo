"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { blogText } from "../../../lib/blog-text";

export default function PostsError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={blogText.title} />
      <ErrorState what="posts" reason={blogText.loadError} onRetry={reset} />
    </>
  );
}
