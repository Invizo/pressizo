import { TASK_PERMISSION } from "@studio/core/work/access";
import { DeniedState } from "@studio/ui";
import type { ReactNode } from "react";
import { PageHeader } from "../../../components/page-header";
import { WorkProvider } from "../../../components/work/work-context";
import { guardPage } from "../../../lib/guard";
import { workText } from "../../../lib/work-text";
import { workUse } from "../../../lib/work-use";

export default async function TasksLayout({ children }: { children: ReactNode }) {
  const guard = await guardPage([TASK_PERMISSION], "/tasks");
  if (!guard.ok)
    return (
      <>
        <PageHeader title={workText.title} />
        <DeniedState what={workText.deniedWhat} permission={guard.missing} title={workText.deniedTitle} />
      </>
    );
  return <WorkProvider use={await workUse(guard.session)}>{children}</WorkProvider>;
}
