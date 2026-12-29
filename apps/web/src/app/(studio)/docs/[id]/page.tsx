import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { listComments } from "@studio/core/docs/comments";
import { getDoc, listDeletedDocs } from "@studio/core/docs/docs";
import { docNames } from "@studio/core/docs/names";
import { refsIn } from "@studio/core/docs/schema";
import { lookAt } from "@studio/core/docs/table/look";
import { rowById } from "@studio/core/docs/table/rows";
import { tableInfo } from "@studio/core/docs/table/tables";
import { ideaOfBrief } from "@studio/core/plan/brief-doc";
import { readWorkspaceName } from "@studio/core/workspace/name";
import type { Metadata } from "next";
import { DocGone } from "../../../../components/docs/doc-gone";
import { DocPage } from "../../../../components/docs/doc-page";
import { docsText } from "../../../../lib/docs-text";
import { guardPage } from "../../../../lib/guard";
import { today } from "../../../../lib/time-zone";

export const metadata: Metadata = { title: "Docs" };
export const dynamic = "force-dynamic";

export default async function OneDocPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { view } = await searchParams;
  const guard = await guardPage([DOC_PERMISSION], `/docs/${id}`);
  // The layout says what is missing.
  if (!guard.ok) return null;
  const { session } = guard;
  const doc = await getDoc(db(), session, id);
  if (!doc) {
    const deleted = (await listDeletedDocs(db(), session)).find((d) => d.id === id);
    return <DocGone deleted={deleted ? { id, title: deleted.title || docsText.untitled } : null} />;
  }
  const [names, comments, workspace, idea, look, row] = await Promise.all([
    docNames(db(), session, refsIn(doc.body)),
    listComments(db(), session, id),
    readWorkspaceName(db()),
    ideaOfBrief(db(), session, id),
    doc.table
      ? lookAt(db(), session, id, {
          view: typeof view === "string" ? view : null,
          today: await today(),
        })
      : null,
    doc.tableId ? rowById(db(), session, id) : null,
  ]);
  const { createdAt: _, updatedAt, ...rest } = doc;
  return (
    <DocPage
      key={id}
      doc={{ ...rest, updatedAt: updatedAt.toISOString() }}
      names={names}
      comments={(comments ?? []).map((c) => ({ ...c, createdAt: c.createdAt.toISOString() }))}
      workspace={workspace}
      idea={idea}
      look={look}
      row={row && { table: tableInfo(row.table), row: row.row, names: row.names }}
    />
  );
}
