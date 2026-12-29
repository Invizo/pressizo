"use client";

import { LoadingState } from "@studio/ui";
import { usePathname } from "next/navigation";
import { TasksHead } from "../../../components/work/tasks-head";
import { workText } from "../../../lib/work-text";

/** One for all pages below, so the heading and the two parts do not jump between them. */
export default function TasksLoading() {
  const path = usePathname();
  const t = workText.loading;
  if (path.startsWith("/tasks/projects/")) return <LoadingState what={t.project} rows={5} />;
  const current = path === "/tasks/projects" ? "/tasks/projects" : "/tasks";
  return (
    <>
      <TasksHead current={current} />
      <LoadingState what={current === "/tasks" ? t.mine : t.projects} rows={5} />
    </>
  );
}
