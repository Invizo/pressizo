"use client";

import type { Project } from "@studio/core/work/projects";
import { landing, STATE_LIMITS } from "@studio/core/work/states";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  Button,
  CloseIcon,
  Dialog,
  DialogContent,
  Input,
  PlusIcon,
  useToast,
} from "@studio/ui";
import { useEffect, useState } from "react";
import { workCall } from "../../lib/work-api";
import { workText } from "../../lib/work-text";
import { useWork } from "./work-context";

const t = workText.states;
/** `id` is null for a state that is not saved yet, `key` holds its row together. */
type Row = { key: string; id: string | null; name: string };
let made = 0;

/** The states of a project: names, order, new ones and removed ones. What moves is said before it is saved. */
export function StatesDialog({
  project,
  counts,
  open,
  onClose,
  onDone,
}: {
  project: Project;
  /** How many tasks stand in each state. */
  counts: Record<string, number>;
  open: boolean;
  onClose: () => void;
  onDone: () => Promise<void> | void;
}) {
  const { csrfToken } = useWork();
  const { show } = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  /** The states and the revision the dialog began with. */
  const [begun, setBegun] = useState(project);
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setBegun(project);
    setRows(project.states.map((s) => ({ key: s.id, id: s.id, name: s.name })));
    setTried(false);
    setProblem("");
    // Only when it opens: a project that was read again meanwhile must not change the fields.
  }, [open]);

  const before = begun.states.map((s) => s.id);
  const kept = rows.flatMap((r) => r.id ?? []);
  const moves = open
    ? begun.states
        .filter((s) => !kept.includes(s.id) && (counts[s.id] ?? 0) > 0)
        .map((s) => {
          const to = landing(before, kept, s.id);
          return {
            id: s.id,
            words: t.landing(counts[s.id]!, s.name, rows.find((r) => r.id === to)?.name ?? ""),
          };
        })
    : [];

  const change = (next: Row[]) => {
    setRows(next);
    setProblem("");
  };
  const swap = (i: number, by: 1 | -1) => {
    const next = [...rows];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    change(next);
  };
  const add = () => {
    const row = { key: `new-${++made}`, id: null, name: "" };
    change([...rows.slice(0, -1), row, rows.at(-1)!]);
    requestAnimationFrame(() => document.getElementById(`state-${row.key}`)?.focus());
  };

  async function save() {
    setTried(true);
    const empty = rows.find((r) => !r.name.trim());
    if (empty) return document.getElementById(`state-${empty.key}`)?.focus();
    setBusy(true);
    const answer = await workCall(`projects/${begun.id}`, csrfToken, {
      method: "PATCH",
      body: { states: rows.map(({ id, name }) => ({ id, name })), revision: begun.revision },
    });
    setBusy(false);
    if (!answer.ok) return setProblem(answer.message);
    show({ title: workText.said.statesSaved, tone: "success", group: "tasks" });
    onClose();
    await onDone();
  }

  const last = rows.length - 1;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t.title}
        description={t.about}
        footer={
          <>
            <Button onClick={onClose}>{workText.cancel}</Button>
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {workText.save}
            </Button>
          </>
        }
      >
        <ol className="m-0 grid list-none gap-2 p-0">
          {rows.map((row, i) => {
            const missing = tried && !row.name.trim();
            const said = row.name.trim() || t.name(i + 1);
            return (
              <li key={row.key} className="grid gap-1">
                {i === last ? (
                  <label htmlFor={`state-${row.key}`} className="text-xs text-text-2">
                    {t.last}
                  </label>
                ) : null}
                <div className="flex items-center gap-1">
                  <Input
                    id={`state-${row.key}`}
                    aria-label={i === last ? undefined : t.name(i + 1)}
                    aria-invalid={missing || undefined}
                    aria-describedby={missing ? `state-${row.key}-error` : undefined}
                    value={row.name}
                    maxLength={STATE_LIMITS.name}
                    onChange={(e) =>
                      change(rows.map((r) => (r.key === row.key ? { ...r, name: e.target.value } : r)))
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !busy) void save();
                    }}
                  />
                  {i === last ? null : (
                    <>
                      <Button
                        size="icon"
                        variant="plain"
                        aria-label={t.up(said)}
                        disabled={i === 0}
                        onClick={() => swap(i, -1)}
                      >
                        <ArrowUpIcon size={16} />
                      </Button>
                      <Button
                        size="icon"
                        variant="plain"
                        aria-label={t.down(said)}
                        disabled={i >= last - 1}
                        onClick={() => swap(i, 1)}
                      >
                        <ArrowDownIcon size={16} />
                      </Button>
                      <Button
                        size="icon"
                        variant="plain"
                        aria-label={t.remove(said)}
                        disabled={rows.length <= STATE_LIMITS.least}
                        onClick={() => change(rows.filter((r) => r.key !== row.key))}
                      >
                        <CloseIcon size={16} />
                      </Button>
                    </>
                  )}
                </div>
                {missing ? (
                  <p id={`state-${row.key}-error`} role="alert" className="text-xs font-medium text-crit">
                    {t.needed}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
        {rows.length < STATE_LIMITS.most ? (
          <Button className="justify-self-start" onClick={add}>
            <PlusIcon size={16} />
            {t.add}
          </Button>
        ) : (
          <p className="text-sm text-text-2">{t.most}</p>
        )}
        {moves.length > 0 ? (
          <ul
            role="status"
            className="m-0 grid list-none gap-1 rounded-md bg-warn-bg px-3 py-2 text-sm text-warn"
          >
            {moves.map((move) => (
              <li key={move.id}>{move.words}</li>
            ))}
          </ul>
        ) : null}
        {problem ? (
          <p role="alert" className="text-sm text-crit">
            {problem}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
