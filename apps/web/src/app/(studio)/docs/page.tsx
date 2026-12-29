import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { listTemplates } from "@studio/core/docs/templates";
import type { Metadata } from "next";
import { DocsHome } from "../../../components/docs/docs-home";
import { guardPage } from "../../../lib/guard";

export const metadata: Metadata = { title: "Docs" };
export const dynamic = "force-dynamic";

export default async function DocsPage() {
  const guard = await guardPage([DOC_PERMISSION], "/docs");
  // The layout says what is missing.
  if (!guard.ok) return null;
  return <DocsHome templates={await listTemplates(db())} />;
}
