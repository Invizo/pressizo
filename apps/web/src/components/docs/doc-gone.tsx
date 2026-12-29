"use client";

import { Button, buttonClasses } from "@studio/ui";
import Link from "next/link";
import { docsText } from "../../lib/docs-text";
import { PageHeader } from "../page-header";
import { useDocActions } from "./doc-actions";

const t = docsText.gone;

/** An address that leads to no doc this member can open. A deleted one can come back from here. */
export function DocGone({ deleted }: { deleted: { id: string; title: string } | null }) {
  const act = useDocActions();
  return (
    <section>
      <PageHeader title={deleted ? deleted.title : t.title} />
      <p className="max-w-[60ch] text-text-2">{deleted ? t.deleted : t.unknown}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {deleted ? (
          <Button variant="primary" onClick={() => void act.back({ ...deleted, parentId: null })}>
            {t.back}
          </Button>
        ) : null}
        <Link href="/docs" className={buttonClasses(deleted ? "default" : "primary")}>
          {t.all}
        </Link>
      </div>
    </section>
  );
}
