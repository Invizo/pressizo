"use client";

import { useLinkStatus } from "next/link";
import { planText as t } from "../../lib/plan-text";

/** Goes inside a link of the plan. While the page behind it is fetched it marks the plan as loading and says so. */
export function Loading() {
  const { pending } = useLinkStatus();
  return pending ? (
    <span data-loading className="sr-only" role="status">
      {t.loading}
    </span>
  ) : null;
}
