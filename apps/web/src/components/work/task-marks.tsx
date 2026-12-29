"use client";

import type { TaskLine } from "@studio/core/work/list";
import type { Priority } from "@studio/core/work/days";
import { AlertIcon, Badge, CommentIcon, cn } from "@studio/ui";
import { workText } from "../../lib/work-text";
import { dueWords, repeatWords } from "../../lib/work-view";
import { useWork } from "./work-context";

const t = workText.task;
type Shown = Pick<TaskLine, "parts" | "comments" | "waitsFor" | "repeat">;

/** The day of a task. A late one says so in words, never by its colour alone. */
export function Due({ task, className }: { task: Pick<TaskLine, "dueOn" | "done">; className?: string }) {
  const { today } = useWork();
  if (!task.dueOn) return null;
  const { day, late } = dueWords(task.dueOn, today, task.done);
  return (
    <span
      className={cn("inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm tabular-nums", className)}
    >
      <span className={task.dueOn === today && !task.done ? "font-medium" : "text-text-2"}>{day}</span>
      {late > 0 ? (
        <Badge tone="crit">
          <AlertIcon size={13} />
          {t.late(late)}
        </Badge>
      ) : null}
    </span>
  );
}

/** Only what differs from normal has a mark. */
export const PriorityBadge = ({ value }: { value: Priority | null }) =>
  value ? (
    <Badge tone={value === "urgent" ? "crit" : value === "high" ? "warn" : "neutral"}>
      {workText.priority[value]}
    </Badge>
  ) : null;

export const hasMarks = (task: Shown) =>
  task.parts.all > 0 || task.comments > 0 || task.waitsFor !== null || task.repeat !== null;

/** The small line under a name: its parts, comments, what it waits for and how often it comes. */
export function Marks({ task }: { task: Shown }) {
  if (!hasMarks(task)) return null;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-text-2">
      {task.parts.all > 0 ? (
        <span className="tabular-nums">{t.parts(task.parts.done, task.parts.all)}</span>
      ) : null}
      {task.comments > 0 ? (
        <span className="inline-flex items-center gap-1 tabular-nums">
          <CommentIcon size={13} />
          <span aria-hidden="true">{task.comments}</span>
          <span className="sr-only">{t.comments(task.comments)}</span>
        </span>
      ) : null}
      {task.repeat ? <span>{repeatWords(task.repeat)}</span> : null}
      {task.waitsFor ? <span className="[overflow-wrap:anywhere]">{t.waits(task.waitsFor.name)}</span> : null}
    </span>
  );
}
