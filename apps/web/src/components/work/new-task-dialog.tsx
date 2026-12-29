"use client";

import type { TaskPerson } from "@studio/core/work/people";
import { Button, Dialog, DialogContent, Field, Input, selectClass, useToast } from "@studio/ui";
import { useEffect, useState } from "react";
import { workCall } from "../../lib/work-api";
import { workText } from "../../lib/work-text";
import { PriorityOptions } from "./task-panel";
import { useWork } from "./work-context";

const t = workText.newTask;
type InProject = { id: string; name: string };
/** The people of each project, asked for once on a page. */
const known = new Map<string, TaskPerson[]>();

/** A new task: its name, and what a team wants to know about it at once. Everything else stands in its panel. */
export function NewTaskDialog({
  open,
  projects,
  stateId,
  onClose,
  onAdded,
  onOpenTask,
}: {
  open: boolean;
  /** Where it can go. The first one is chosen. */
  projects: InProject[];
  /** The state it starts in; the first one without. */
  stateId?: string | undefined;
  onClose: () => void;
  onAdded: () => Promise<void> | void;
  onOpenTask: (id: string, projectId: string) => void;
}) {
  const { csrfToken, memberId } = useWork();
  const { show } = useToast();
  const [project, setProject] = useState(projects[0]?.id ?? "");
  const [people, setPeople] = useState<TaskPerson[]>([]);
  const [name, setName] = useState("");
  const [person, setPerson] = useState("");
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState("");
  const [problem, setProblem] = useState<{ code: string; words: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setProject((now) => (projects.some((p) => p.id === now) ? now : (projects[0]?.id ?? "")));
    setName("");
    setDue("");
    setPriority("");
    setPerson(memberId);
    setProblem(null);
    // Only when it opens: a list that was read again meanwhile must not empty the fields.
  }, [open]);

  useEffect(() => {
    if (!open || !project) return;
    let stale = false;
    setPeople(known.get(project) ?? []);
    void workCall<{ people: TaskPerson[] }>(`people?project=${project}`, csrfToken).then((answer) => {
      if (stale || !answer.ok) return;
      known.set(project, answer.data.people);
      setPeople(answer.data.people);
    });
    return () => void (stale = true);
  }, [open, project, csrfToken]);

  const chosen = people.some((p) => p.id === person) ? person : "";
  async function add(another: boolean) {
    const written = name.trim();
    if (!written) return setProblem({ code: "name_needed", words: t.needed });
    setBusy(true);
    if (another) {
      // Empty at once, because the next name is typed while this one is saved.
      setName("");
      document.getElementById("new-task-name")?.focus();
    }
    const made = await workCall<{ id: string }>("tasks", csrfToken, {
      method: "POST",
      body: {
        projectId: project,
        name: written,
        stateId,
        personId: chosen || null,
        dueOn: due || null,
        priority: priority || null,
      },
    });
    setBusy(false);
    if (!made.ok) {
      setName((now) => now || written);
      return setProblem({ code: made.code, words: made.message });
    }
    const { id } = made.data;
    show({
      title: workText.said.added(projects.find((p) => p.id === project)!.name),
      tone: "success",
      group: "tasks",
      ...(!another && {
        action: {
          label: workText.said.openIt,
          altText: workText.said.openAlt,
          onSelect: () => onOpenTask(id, project),
        },
      }),
    });
    setProblem(null);
    if (!another) onClose();
    await onAdded();
  }

  const forName = problem?.code.startsWith("name") ? problem.words : undefined;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t.title}
        footer={
          <>
            <Button disabled={busy} onClick={() => void add(true)}>
              {t.another}
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void add(false)}>
              {t.add}
            </Button>
          </>
        }
      >
        <Field id="new-task-name" label={t.name} error={forName}>
          <Input
            data-first=""
            value={name}
            maxLength={200}
            onChange={(e) => {
              setName(e.target.value);
              setProblem(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !busy) void add(false);
            }}
          />
        </Field>
        {projects.length > 1 ? (
          <Field id="new-task-project" label={t.project}>
            <select className={selectClass} value={project} onChange={(e) => setProject(e.target.value)}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field id="new-task-person" label={t.person}>
          <select className={selectClass} value={chosen} onChange={(e) => setPerson(e.target.value)}>
            <option value="">{workText.task.nobody}</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="new-task-due" label={t.due}>
            <Input type="date" max="2999-12-31" value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
          <Field id="new-task-priority" label={t.priority}>
            <select className={selectClass} value={priority} onChange={(e) => setPriority(e.target.value)}>
              <PriorityOptions />
            </select>
          </Field>
        </div>
        {problem && !forName ? (
          <p role="alert" className="text-sm text-crit">
            {problem.words}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
