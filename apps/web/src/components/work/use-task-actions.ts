"use client";

import type { TaskFields, TaskSaved } from "@studio/core/work/tasks";
import { useToast } from "@studio/ui";
import { useCallback } from "react";
import type { ApiAnswer } from "../../lib/api-call";
import { longDay } from "../../lib/day-label";
import { workCall } from "../../lib/work-api";
import { workText as t } from "../../lib/work-text";
import { useWork } from "./work-context";

export type Fields = Partial<TaskFields> & { done?: boolean };
type Moved = { id: string; name: string; stateId: string; done: boolean };

/** What every list and the panel do with a task. `onChanged` reads the page again. */
export function useTaskActions(onChanged: () => Promise<void> | void) {
  const { csrfToken } = useWork();
  const { show } = useToast();

  const say = useCallback(
    (title: string, tone: "success" | "error", more: { description?: string; undo?: () => void } = {}) =>
      show({
        title,
        tone,
        group: "tasks",
        ...(more.description && { description: more.description }),
        ...(more.undo && { action: { label: t.undo, altText: t.undoAlt, onSelect: more.undo } }),
      }),
    [show],
  );

  const send = useCallback(
    (id: string, fields: Fields, was?: Partial<TaskFields>) =>
      workCall<TaskSaved>(`tasks/${id}`, csrfToken, { method: "PATCH", body: { fields, was } }),
    [csrfToken],
  );

  /** Says what went wrong, or `done`, and reads the page again either way. */
  const after = useCallback(
    async (answer: ApiAnswer<unknown>, done: () => void) => {
      if (answer.ok) done();
      else say(answer.message, "error");
      await onChanged();
      return answer.ok;
    },
    [say, onChanged],
  );

  /** Puts a task into a state, or ticks it. The message takes it back. */
  const move = useCallback(
    async (task: Moved, to: { id: string; name: string; done: boolean } | boolean): Promise<boolean> => {
      const fields: Fields = typeof to === "boolean" ? { done: to } : { stateId: to.id };
      const done = typeof to === "boolean" ? to : to.done;
      const answer = await send(task.id, fields, { stateId: task.stateId });
      return after(answer, () => {
        const { next, waited, stateId } = (answer as { data: TaskSaved }).data;
        const title = done
          ? t.said.done(task.name)
          : task.done
            ? t.said.reopened(task.name)
            : t.said.moved(task.name, typeof to === "boolean" ? "" : to.name);
        const description = [next && t.said.next(longDay(next.dueOn)), waited && t.said.waited(waited)]
          .filter(Boolean)
          .join(" ");
        say(title, "success", {
          description,
          undo: () =>
            // Only while it still stands where this put it: somebody else may have moved it on.
            void send(task.id, { stateId: task.stateId }, { stateId }).then((back) =>
              after(back, () => undefined),
            ),
        });
      });
    },
    [send, after, say],
  );

  const restore = useCallback(
    async (task: { id: string; name: string }) => {
      const answer = await workCall(`tasks/${task.id}/restore`, csrfToken, { method: "POST" });
      return after(answer, () => say(t.said.restored(task.name), "success"));
    },
    [csrfToken, after, say],
  );
  const remove = useCallback(
    async (task: { id: string; name: string }) => {
      const answer = await workCall(`tasks/${task.id}`, csrfToken, { method: "DELETE" });
      return after(answer, () =>
        say(t.said.deleted(task.name), "success", { undo: () => void restore(task) }),
      );
    },
    [csrfToken, after, say, restore],
  );
  return { say, send, move, remove, restore };
}
