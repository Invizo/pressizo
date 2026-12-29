"use client";

import type { ReactNode } from "react";
import { DocTree } from "./doc-tree";
import { useDocs } from "./docs-context";

/**
 * The tree at the left and the page at the right. Where there is no room for both, the tree stands on the home page of
 * Docs, and the path above a doc leads there.
 */
export function DocsFrame({ children }: { children: ReactNode }) {
  const { docs } = useDocs();
  if (docs.length === 0) return children;
  return (
    <div data-wide="" className="@container/docs">
      <div className="grid items-start gap-5 @4xl/docs:grid-cols-[232px_minmax(0,1fr)]">
        <DocTree className="sticky top-[4.75rem] hidden max-h-[calc(100dvh-6rem)] overflow-y-auto p-0.5 @4xl/docs:grid" />
        <div>{children}</div>
      </div>
    </div>
  );
}
