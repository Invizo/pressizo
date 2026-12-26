"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { composeText as t } from "../../../lib/compose-text";

export default function ComposeError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={t.title} />
      <ErrorState
        what="the composer"
        reason="The accounts or files could not be read from the database. Try again; if it keeps failing, check the Studio's health page."
        onRetry={reset}
      />
    </>
  );
}
