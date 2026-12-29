"use client";

import type { DeletedTask } from "@studio/core/work/list";
import { Button, Dialog, DialogContent, LoadingState } from "@studio/ui";
import { useCallback, useEffect, useState } from "react";
import { dayWords } from "../../lib/docs-text";
import { workCall } from "../../lib/work-api";
import { workText } from "../../lib/work-text";
import type { Sent } from "../../lib/work-view";
import { useTaskActions } from "./use-task-actions";
import { useWork } from "./work-context";

const t = workText.deleted;

/** What was deleted from a project in the last 30 days, to bring it back. */
export function DeletedTasks({
  projectId,
  open,
  onClose,
  onChanged,
}: {
  projectId: string;
  open: boolean;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const { csrfToken, timeZone } = useWork();
  const [list, setList] = useState<Sent<DeletedTask>[] | null>(null);
  const [problem, setProblem] = useState("");
  const { restore } = useTaskActions(onChanged);
  const load = useCallback(async () => {
    const answer = await workCall<{ tasks: Sent<DeletedTask>[] }>(`projects/${projectId}/deleted`, csrfToken);
    setProblem(answer.ok ? "" : answer.message);
    setList(answer.ok ? answer.data.tasks : []);
  }, [projectId, csrfToken]);
  useEffect(() => {
    if (open) void load();
    else setList(null);
  }, [open, load]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t.title} description={t.about}>
        {problem ? (
          <p role="alert" className="text-crit">
            {problem}
          </p>
        ) : !list ? (
          <LoadingState what={t.title.toLowerCase()} rows={2} />
        ) : list.length === 0 ? (
          <p className="text-text-2">{t.empty}</p>
        ) : (
          <ul className="m-0 grid list-none divide-y divide-border p-0">
            {list.map((task) => (
              <li key={task.id} className="flex items-center gap-3 py-2">
                <span className="grid min-w-0 flex-1 text-sm">
                  <span className="[overflow-wrap:anywhere]">{task.name}</span>
                  <span className="text-xs text-text-2">
                    {t.on(dayWords(task.deletedAt, timeZone, new Date()))}
                  </span>
                </span>
                <Button aria-label={t.restoreLabel(task.name)} onClick={() => void restore(task).then(load)}>
                  {t.restore}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
