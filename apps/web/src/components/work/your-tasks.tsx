"use client";

import type { MyTasks } from "@studio/core/work/list";
import { buttonClasses } from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { workCall } from "../../lib/work-api";
import { workText } from "../../lib/work-text";
import { TaskRow, TaskRows } from "./task-row";
import { useLive } from "./use-live";
import { useTaskActions } from "./use-task-actions";
import { useWork } from "./work-context";

const t = workText.home;
const IN_VIEW = 5;

/** On Home: the next five open tasks of the member, late ones first. A tick finishes one in its project. */
export function YourTasks({ initial }: { initial: MyTasks }) {
  const { csrfToken } = useWork();
  const router = useRouter();
  const { data, reload, patch } = useLive(initial, () => workCall<MyTasks>("tasks", csrfToken));
  const { move } = useTaskActions(reload);
  const more = data.tasks.length - IN_VIEW;
  return (
    <section
      aria-labelledby="your-tasks"
      data-testid="your-tasks"
      className="grid gap-3 rounded-lg bg-surface p-4 shadow-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="your-tasks" className="text-md font-strong">
          {t.title}
        </h2>
        <Link href="/tasks" className={buttonClasses("default")}>
          {more > 0 ? t.more(more) : t.all}
        </Link>
      </div>
      {data.tasks.length === 0 ? (
        <p className="text-text-2">{t.none}</p>
      ) : (
        <TaskRows label={t.title} bare>
          {data.tasks.slice(0, IN_VIEW).map((task) => {
            const href = `/tasks?task=${task.id}`;
            return (
              <TaskRow
                key={task.id}
                task={task}
                person={false}
                href={href}
                about={task.project.name}
                onOpen={() => router.push(href)}
                onTick={(done) => {
                  patch((now) => ({
                    ...now,
                    tasks: now.tasks.map((x) => (x.id === task.id ? { ...x, done } : x)),
                  }));
                  void move(task, done);
                }}
              />
            );
          })}
        </TaskRows>
      )}
    </section>
  );
}
