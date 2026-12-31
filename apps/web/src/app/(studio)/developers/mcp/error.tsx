"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../../components/page-header";
import { toolsText } from "../../../../lib/tools-text";

export default function McpError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={toolsText.mcpTitle} />
      <ErrorState
        what="connected tools"
        reason="The settings and connections could not be read from the database. Try again; if it keeps failing, check the Studio's health page."
        onRetry={reset}
      />
    </>
  );
}
