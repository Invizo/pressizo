"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../components/page-header";
import { accountsText } from "../../../lib/accounts-text";

export default function AccountsError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title={accountsText.title} />
      <ErrorState
        what="accounts"
        reason="The accounts could not be read from the database. Try again; if it keeps failing, check the Studio's health page."
        onRetry={reset}
      />
    </>
  );
}
