"use client";

import type { TemplateItem } from "@studio/core/docs/templates";
import { Button, CloseIcon, Dialog, DialogContent, DocIcon, PlusIcon, TableIcon } from "@studio/ui";
import Link from "next/link";
import { useState } from "react";
import { dayWords, docsText } from "../../lib/docs-text";
import { PageHeader } from "../page-header";
import { DocTree } from "./doc-tree";
import { useDocActions } from "./doc-actions";
import { useDocs } from "./docs-context";

const t = docsText.home;
const SHOWN = 6;

/** What changed last, and the templates to begin with. */
export function DocsHome({ templates: given }: { templates: TemplateItem[] }) {
  const { docs, titleOf, pathOf, newDoc, timeZone, now } = useDocs();
  const [templates, setTemplates] = useState(given);
  const last = [...docs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, SHOWN);

  return (
    <div className="grid gap-6">
      <PageHeader title={docsText.title} description={docsText.about}>
        {docs.length > 0 ? (
          <>
            <Button onClick={() => void newDoc({ table: true })}>
              <TableIcon size={16} />
              {docsText.tree.newTable}
            </Button>
            <Button variant="primary" onClick={() => void newDoc()}>
              <PlusIcon size={16} />
              {docsText.tree.newDoc}
            </Button>
          </>
        ) : null}
      </PageHeader>
      {docs.length === 0 ? (
        <section className="-mt-4 grid justify-items-start gap-3 rounded-lg bg-surface p-6 shadow-card">
          <h2 className="text-lg font-strong tracking-tight">{t.emptyTitle}</h2>
          <p className="max-w-[60ch] text-text-2">{t.emptyBody}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => void newDoc()}>
              <PlusIcon size={16} />
              {t.emptyDoc}
            </Button>
            <Button onClick={() => void newDoc({ table: true })}>
              <TableIcon size={16} />
              {docsText.tree.newTable}
            </Button>
          </div>
        </section>
      ) : (
        <>
          <DocTree className="-mt-4 rounded-lg bg-surface p-3 shadow-card @4xl/docs:hidden" />
          <section aria-labelledby="docs-last" className="grid gap-2 @4xl/docs:-mt-4">
            <h2 id="docs-last" className="text-md font-strong">
              {t.last}
            </h2>
            <ul className="m-0 list-none divide-y divide-border rounded-lg bg-surface p-0 shadow-card">
              {last.map((d) => (
                <li key={d.id} className="px-4 py-2.5">
                  <Link
                    href={`/docs/${d.id}`}
                    className="font-medium text-link underline underline-offset-3 [overflow-wrap:anywhere] touch:flex touch:min-h-tap touch:items-center"
                  >
                    {titleOf(d.id)}
                  </Link>
                  <p className="text-xs text-text-2">
                    {[
                      pathOf(d.id)
                        .map((p) => p.title || docsText.untitled)
                        .join(" / "),
                      docsText.edited(dayWords(d.updatedAt, timeZone, new Date(now)), d.updatedBy),
                      d.privateToMe ? docsText.tree.mine : "",
                    ]
                      .filter(Boolean)
                      .join(". ")}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
      <section aria-labelledby="docs-start" className="grid gap-2">
        <h2 id="docs-start" className="text-md font-strong">
          {t.start}
        </h2>
        <TemplateList
          templates={templates}
          onChoose={(x) => void newDoc({ template: x.id, title: x.title })}
          onDeleted={(id) => setTemplates((list) => list.filter((x) => x.id !== id))}
        />
      </section>
    </div>
  );
}

/** The templates as buttons. Those the team keeps can be deleted here. */
export function TemplateList({
  templates,
  onChoose,
  onDeleted,
}: {
  templates: TemplateItem[];
  onChoose: (template: TemplateItem) => void;
  onDeleted?: (id: string) => void;
}) {
  const [asked, setAsked] = useState<TemplateItem | null>(null);
  const act = useDocActions();
  return (
    <>
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(280px,100%),1fr))] gap-2 p-0">
        {templates.map((x) => (
          <li key={x.id} className="relative flex">
            <button
              type="button"
              onClick={() => onChoose(x)}
              className="flex min-h-14 flex-1 items-center gap-3 rounded-lg bg-surface py-2 pl-3 pr-3 text-left shadow-control hover:bg-hover active:bg-pressed"
            >
              <DocIcon size={18} className="flex-none text-text-2" />
              <span className={x.own && onDeleted ? "grid pr-7" : "grid"}>
                <span className="font-medium [overflow-wrap:anywhere]">{x.title}</span>
                <span className="text-xs text-text-2">{x.about}</span>
              </span>
            </button>
            {x.own && onDeleted ? (
              <button
                type="button"
                aria-label={t.deleteTemplate(x.title)}
                onClick={() => setAsked(x)}
                className="absolute right-1 top-1 grid size-7 place-items-center rounded-md text-text-2 hover:bg-pressed hover:text-text touch:size-tap"
              >
                <CloseIcon size={14} />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <Dialog open={asked !== null} onOpenChange={(open) => !open && setAsked(null)}>
        {asked ? (
          <DialogContent
            title={t.templateDeleteAsk(asked.title)}
            description={t.templateDeleteBody}
            footer={
              <>
                <Button onClick={() => setAsked(null)}>{docsText.cancel}</Button>
                <Button
                  variant="critical"
                  onClick={async () => {
                    const { id, title } = asked;
                    setAsked(null);
                    if (await act.call(`/templates/${id}`, "DELETE", undefined, t.templateDeleted(title)))
                      onDeleted?.(id);
                  }}
                >
                  {t.templateDelete}
                </Button>
              </>
            }
          />
        ) : null}
      </Dialog>
    </>
  );
}
