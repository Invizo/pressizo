import type { ReactNode } from "react";
import { workText as t } from "../../lib/work-text";
import { PageHeader } from "../page-header";
import { PartTabs } from "../part-tabs";

/** The heading of both parts of the page, with what can be made on it. */
export function TasksHead({
  current,
  children,
}: {
  current: "/tasks" | "/tasks/projects";
  children?: ReactNode;
}) {
  return (
    <>
      <PageHeader title={t.title} description={t.about}>
        {children}
      </PageHeader>
      <div className="mb-4">
        <PartTabs
          label={t.parts.label}
          current={current}
          parts={[
            { href: "/tasks", label: t.parts.mine },
            { href: "/tasks/projects", label: t.parts.projects },
          ]}
        />
      </div>
    </>
  );
}
