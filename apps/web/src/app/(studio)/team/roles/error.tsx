"use client";

import { ErrorState } from "@studio/ui";
import { PageHeader } from "../../../../components/page-header";
import { peopleText } from "../../../../lib/people-text";

export default function RolesError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <PageHeader title="Roles" />
      <ErrorState what="list of roles" reason={peopleText.rolesLoadFailed} onRetry={reset} />
    </>
  );
}
