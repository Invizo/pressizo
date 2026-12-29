import { db } from "@studio/core/db/client";
import { TASK_PERMISSION } from "@studio/core/work/access";
import { myTasks } from "@studio/core/work/list";
import { listProjects } from "@studio/core/work/projects";
import type { Metadata } from "next";
import { MyTasksPage } from "../../../components/work/my-tasks";
import { guardPage } from "../../../lib/guard";
import { today } from "../../../lib/time-zone";

export const metadata: Metadata = { title: "Tasks" };
export const dynamic = "force-dynamic";

export default async function TasksPage() {
  const guard = await guardPage([TASK_PERMISSION], "/tasks");
  // The layout says what is missing.
  if (!guard.ok) return null;
  const day = await today();
  const [mine, projects] = await Promise.all([
    myTasks(db(), guard.session, day),
    listProjects(db(), guard.session, day),
  ]);
  return <MyTasksPage initial={mine} projects={projects.map(({ id, name }) => ({ id, name }))} />;
}
