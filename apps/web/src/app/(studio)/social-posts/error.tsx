"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { socialPostsText as t } from "../../../lib/social-posts-text";

export default function SocialPostsError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={t.title} />
      <ErrorState what="social posts" reason={t.loadError} onRetry={reset} />
    </>
  );
}
