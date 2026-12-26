"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { filesText } from "../../../lib/files-text";

export default function FilesError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={filesText.title} />
      <ErrorState
        what="files"
        reason="The file list could not be read from the database. Try again; if it keeps failing, check the Studio's health page."
        onRetry={reset}
      />
    </>
  );
}
