"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { ApiParts } from "../../../components/tools/parts";
import { toolsText } from "../../../lib/tools-text";

export default function ApiAndMcpError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={toolsText.title} />
      <ApiParts current="/api-and-mcp" />
      <ErrorState
        what="connected tools"
        reason="The settings, apps and tokens could not be read from the database. Try again; if it keeps failing, check the Studio's health page."
        onRetry={reset}
      />
    </>
  );
}
