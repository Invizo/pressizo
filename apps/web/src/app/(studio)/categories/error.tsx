"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { termsText as t } from "../../../lib/terms-text";

export default function CategoriesError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={t.title} />
      <ErrorState what="categories" reason={t.loadError} onRetry={reset} />
    </>
  );
}
