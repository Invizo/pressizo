"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../../../components/page-header";
import { ApiParts } from "../../../../../components/tools/parts";
import { toolsText } from "../../../../../lib/tools-text";

export default function ScriptsError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={toolsText.apiTitle} />
      <ApiParts current="/developers/api/scripts" />
      <ErrorState
        what="access tokens"
        reason="They could not be read from the database. Try again; if it keeps failing, check the Studio's health page."
        onRetry={reset}
      />
    </>
  );
}
