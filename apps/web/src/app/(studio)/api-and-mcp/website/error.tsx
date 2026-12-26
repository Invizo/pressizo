"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../../components/page-header";
import { ApiParts } from "../../../../components/tools/parts";
import { toolsText } from "../../../../lib/tools-text";

export default function YourWebsiteError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={toolsText.title} />
      <ApiParts current="/api-and-mcp/website" />
      <ErrorState
        what="website keys"
        reason="The Studio got no answer from its database. A website that keeps a copy of the posts goes on showing it."
        onRetry={reset}
      />
    </>
  );
}
