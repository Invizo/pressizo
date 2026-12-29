"use client";

import type { TaskLine } from "@studio/core/work/list";
import { cn } from "@studio/ui";
import type { ReactNode } from "react";
import { workText } from "../../lib/work-text";
import { Due, Marks, PriorityBadge } from "./task-marks";

const t = workText.task;

/** A list of tasks. Its rows look at the width of the list, because the assistant can stand beside it. */
export const TaskRows = ({
  label,
  bare = false,
  children,
}: {
  label: string;
  /** true: it stands in a card already. */
  bare?: boolean;
  children: ReactNode;
}) => (
  <ul
    aria-label={label}
    className={cn(
      "@container/rows m-0 list-none divide-y divide-border p-0",
      bare ? "-mx-2" : "rounded-lg bg-surface shadow-card",
    )}
  >
    {children}
  </ul>
);

export function TaskRow({
  task,
  href,
  about,
  person,
  onOpen,
  onTick,
}: {
  task: TaskLine;
  /** Where the task opens in a tab of its own. */
  href: string;
  /** What the list does not say itself: the project of a task, or its state. */
  about?: ReactNode;
  /** false in a list of one person. */
  person: boolean;
  onOpen: () => void;
  onTick: (done: boolean) => void;
}) {
  return (
    <li
      data-task={task.id}
      className={cn(
        "relative grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-1 px-2 py-1.5 hover:bg-hover @2xl/rows:items-center @2xl/rows:gap-x-3",
        person
          ? "@2xl/rows:grid-cols-[auto_minmax(0,1fr)_4.5rem_9rem_13rem]"
          : "@2xl/rows:grid-cols-[auto_minmax(0,1fr)_4.5rem_13rem]",
      )}
    >
      <label className="relative z-1 grid size-7 cursor-pointer place-items-center touch:size-tap">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={task.done}
          aria-label={t.done(task.name)}
          onChange={(e) => onTick(e.target.checked)}
        />
      </label>
      <div className="grid min-w-0 gap-0.5 py-0.5 touch:min-h-tap touch:content-center">
        {/* The whole row opens the task; the tick and links in the row lie above this one. */}
        <a
          href={href}
          className={cn(
            "justify-self-start font-medium after:absolute after:inset-0 no-underline [overflow-wrap:anywhere] inline-flex min-h-6 items-center hover:underline",
            // A link below it takes its own 44 px from the row, so the name needs more of them here.
            about && typeof about !== "string" ? "touch:min-h-9" : "touch:min-h-7",
            task.done ? "text-text-2 line-through" : "text-text",
          )}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
            e.preventDefault();
            onOpen();
          }}
        >
          {task.name}
        </a>
        {about ? (
          <span className="flex flex-wrap items-center gap-x-2 text-xs text-text-2 [overflow-wrap:anywhere]">
            {about}
          </span>
        ) : null}
        <Marks task={task} />
        {/* On a phone what stands in columns otherwise follows the name. */}
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 empty:hidden @2xl/rows:hidden">
          <PriorityBadge value={task.priority} />
          <Due task={task} />
          {person && task.person ? <span className="text-sm text-text-2">{task.person.name}</span> : null}
        </span>
      </div>
      <span className="hidden @2xl/rows:block">
        <PriorityBadge value={task.priority} />
      </span>
      {person ? (
        <span
          className={cn("hidden truncate text-sm @2xl/rows:block", !task.person && "text-text-2")}
          title={task.person?.name}
        >
          {task.person?.name ?? t.nobody}
        </span>
      ) : null}
      <span className="hidden @2xl/rows:block">
        {task.dueOn ? <Due task={task} /> : <span className="text-sm text-text-2">{t.noDay}</span>}
      </span>
    </li>
  );
}
