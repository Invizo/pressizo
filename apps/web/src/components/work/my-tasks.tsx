"use client";

import type { MyTask, MyTasks } from "@studio/core/work/list";
import { BUCKETS, bucketOf } from "@studio/core/work/days";
import { Button, EmptyState, PlusIcon } from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { workCall } from "../../lib/work-api";
import { workText } from "../../lib/work-text";
import { NewTaskDialog } from "./new-task-dialog";
import { ProjectDialog } from "./project-dialog";
import { TaskPanel } from "./task-panel";
import { TaskRow, TaskRows } from "./task-row";
import { TasksHead } from "./tasks-head";
import { useLive } from "./use-live";
import { useOpenTask } from "./use-open-task";
import { useTaskActions } from "./use-task-actions";
import { useWork } from "./work-context";

const t = workText.mine;

/** The open tasks of the member from every project: late, today, next, without a day. */
export function MyTasksPage({
  initial,
  projects,
}: {
  initial: MyTasks;
  /** Active projects, for a new task. */
  projects: { id: string; name: string }[];
}) {
  const { csrfToken, today, canManage } = useWork();
  const router = useRouter();
  /** Tasks that wait for another one are shown too. */
  const all = useRef(false);
  const { data, lost, reload, patch } = useLive(initial, () =>
    workCall<MyTasks>(`tasks${all.current ? "?waiting=1" : ""}`, csrfToken),
  );
  const { id, open, close } = useOpenTask();
  const { move } = useTaskActions(reload);
  const [adding, setAdding] = useState(false);
  const [starting, setStarting] = useState(false);

  const tick = (task: MyTask, done: boolean) => {
    patch((now) => ({ ...now, tasks: now.tasks.map((x) => (x.id === task.id ? { ...x, done } : x)) }));
    void move(task, done);
  };
  const groups = BUCKETS.map((bucket) => ({
    bucket,
    tasks: data.tasks.filter((task) => bucketOf(task.dueOn, today) === bucket),
  })).filter((g) => g.tasks.length > 0);

  return (
    <>
      <TasksHead current="/tasks">
        {canManage && projects.length > 0 ? (
          <Button onClick={() => setStarting(true)}>{workText.newProject.button}</Button>
        ) : null}
        {projects.length > 0 ? (
          <Button variant="primary" onClick={() => setAdding(true)}>
            <PlusIcon size={16} />
            {workText.newTask.title}
          </Button>
        ) : null}
      </TasksHead>
      {lost ? (
        <p role="status" className="mb-3 text-sm text-text-2">
          {workText.reachLost}
        </p>
      ) : null}
      {data.tasks.length === 0 && data.waiting === 0 ? (
        projects.length === 0 ? (
          <EmptyState
            title={t.noProjectTitle}
            description={canManage ? t.noProjectBody : t.noProjectAsk}
            action={
              canManage ? (
                <Button variant="primary" onClick={() => setStarting(true)}>
                  {workText.newProject.button}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <EmptyState
            title={t.emptyTitle}
            description={t.emptyBody}
            action={<Button onClick={() => setAdding(true)}>{workText.newTask.title}</Button>}
          />
        )
      ) : (
        <div className="grid gap-5">
          {groups.map(({ bucket, tasks }) => (
            <section key={bucket} aria-labelledby={`my-${bucket}`} className="grid gap-2">
              <h2 id={`my-${bucket}`} className="text-md font-strong">
                {t.heads[bucket]}{" "}
                <span className="text-sm font-normal tabular-nums text-text-2">{tasks.length}</span>
              </h2>
              <TaskRows label={t.heads[bucket]}>
                {tasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    person={false}
                    href={`/tasks?task=${task.id}`}
                    about={
                      <>
                        <Link
                          href={`/tasks/projects/${task.project.id}`}
                          className="relative z-1 inline-flex min-h-6 items-center text-link hover:underline touch:min-h-tap"
                        >
                          {task.project.name}
                        </Link>
                        <span>{task.state}</span>
                      </>
                    }
                    onOpen={() => open(task.id)}
                    onTick={(done) => tick(task, done)}
                  />
                ))}
              </TaskRows>
            </section>
          ))}
          {data.waiting > 0 ? (
            <p className="flex flex-wrap items-center gap-2 text-text-2">
              {t.waiting(data.waiting)}
              <Button
                onClick={() => {
                  all.current = true;
                  void reload();
                }}
              >
                {t.showWaiting(data.waiting)}
              </Button>
            </p>
          ) : null}
        </div>
      )}
      <TaskPanel id={id} onOpen={open} onClose={close} onChanged={reload} />
      <NewTaskDialog
        open={adding}
        projects={projects}
        onClose={() => setAdding(false)}
        onAdded={reload}
        onOpenTask={open}
      />
      <ProjectDialog
        open={starting}
        onClose={() => setStarting(false)}
        onDone={(project) => router.push(`/tasks/projects/${project}`)}
      />
    </>
  );
}
