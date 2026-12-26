"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { integrationsText } from "../../../lib/integrations-text";

export default function IntegrationsError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={integrationsText.title} />
      <ErrorState
        what="integrations"
        reason="The connection details could not be read from the database. Try again; if it keeps failing, check the Studio's health page."
        onRetry={reset}
      />
    </>
  );
}
