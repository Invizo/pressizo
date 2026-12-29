import { db } from "@studio/core/db/client";
import { TASK_PERMISSION } from "@studio/core/work/access";
import { projectTasks } from "@studio/core/work/list";
import { taskPeople } from "@studio/core/work/people";
import { getProject } from "@studio/core/work/projects";
import { buttonClasses, EmptyState } from "@studio/ui";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { ProjectPage } from "../../../../../components/work/project-page";
import { guardPage } from "../../../../../lib/guard";
import { workText as t } from "../../../../../lib/work-text";
import { LOOK_COOKIE } from "../../../../../lib/work-view";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const guard = await guardPage([TASK_PERMISSION], `/tasks/projects/${id}`);
  const project = guard.ok ? await getProject(db(), guard.session, id) : null;
  return { title: project?.name ?? "Project" };
}

export default async function OneProjectPage({ params }: Props) {
  const { id } = await params;
  const guard = await guardPage([TASK_PERMISSION], `/tasks/projects/${id}`);
  // The layout says what is missing.
  if (!guard.ok) return null;
  const project = await getProject(db(), guard.session, id);
  if (!project)
    return (
      <EmptyState
        title={t.gone.title}
        description={t.gone.project}
        action={
          <Link href="/tasks/projects" className={buttonClasses()}>
            {t.gone.toProjects}
          </Link>
        }
      />
    );
  const [tasks, people] = await Promise.all([
    projectTasks(db(), guard.session, id),
    taskPeople(db(), project.app?.slug ?? null),
  ]);
  return (
    <ProjectPage
      key={id}
      initial={{ project, ...tasks }}
      people={people}
      remembered={(await cookies()).get(LOOK_COOKIE)?.value}
    />
  );
}
