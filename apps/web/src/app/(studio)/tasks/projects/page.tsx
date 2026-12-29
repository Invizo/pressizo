import { db } from "@studio/core/db/client";
import { listAppOptions } from "@studio/core/team/apps";
import { TASK_PERMISSION } from "@studio/core/work/access";
import { listProjects } from "@studio/core/work/projects";
import type { Metadata } from "next";
import { ProjectList } from "../../../../components/work/project-list";
import { chosenApp } from "../../../../lib/chosen-app";
import { guardPage } from "../../../../lib/guard";
import { today } from "../../../../lib/time-zone";

export const metadata: Metadata = { title: "Projects" };
export const dynamic = "force-dynamic";

type Search = Promise<{ app?: string; archived?: string }>;

export default async function ProjectsPage({ searchParams }: { searchParams: Search }) {
  const guard = await guardPage([TASK_PERMISSION], "/tasks/projects");
  // The layout says what is missing.
  if (!guard.ok) return null;
  const { session } = guard;
  const query = await searchParams;
  const archived = query.archived === "1";
  const [projects, apps] = await Promise.all([
    listProjects(db(), session, await today(), { archived }),
    listAppOptions(db(), session.member.appScope),
  ]);
  const app = await chosenApp(query.app, apps);
  // What belongs to no app is for the whole team, so it stands beside the projects of every app.
  const shown = projects.filter((p) => !app || !p.app || p.app.slug === app);
  return (
    <ProjectList projects={shown} hidden={projects.length - shown.length} app={app} archived={archived} />
  );
}
