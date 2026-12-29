"use client";

import type { Project } from "@studio/core/work/projects";
import { STATE_SETS, type StateSet } from "@studio/core/work/states";
import { Button, Dialog, DialogContent, Field, Input, selectClass, useToast } from "@studio/ui";
import { useEffect, useState } from "react";
import { workCall } from "../../lib/work-api";
import { workText } from "../../lib/work-text";
import { useWork } from "./work-context";

const t = workText.newProject;
const SETS = Object.keys(STATE_SETS) as StateSet[];

/** A new project, or the name and the app of one that is there. */
export function ProjectDialog({
  open,
  project,
  app: firstApp = "",
  onClose,
  onDone,
}: {
  open: boolean;
  project?: Pick<Project, "id" | "name" | "app" | "revision">;
  /** The app a new project begins with. */
  app?: string;
  onClose: () => void;
  onDone: (id: string) => Promise<void> | void;
}) {
  const { csrfToken, apps } = useWork();
  const { show } = useToast();
  const [name, setName] = useState("");
  const [app, setApp] = useState("");
  const [set, setSet] = useState<StateSet>("simple");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setName(project?.name ?? "");
    setApp(project ? (project.app?.slug ?? "") : firstApp);
    setProblem("");
    // Only when it opens: a project that was read again meanwhile must not change the fields.
  }, [open]);

  async function save() {
    if (!name.trim()) return setProblem(t.needed);
    setBusy(true);
    const appSlug = app || null;
    const answer = project
      ? await workCall(`projects/${project.id}`, csrfToken, {
          method: "PATCH",
          body: { name, appSlug, revision: project.revision },
        })
      : await workCall<{ id: string }>("projects", csrfToken, {
          method: "POST",
          body: { name, appSlug, states: set },
        });
    setBusy(false);
    if (!answer.ok) return setProblem(answer.message);
    show({
      title: project ? workText.said.projectSaved : workText.said.project(name.trim()),
      tone: "success",
      group: "tasks",
    });
    onClose();
    await onDone(project?.id ?? (answer.data as { id: string }).id);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={project ? t.editTitle : t.title}
        footer={
          <>
            <Button onClick={onClose}>{workText.cancel}</Button>
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {project ? workText.save : t.create}
            </Button>
          </>
        }
      >
        <Field id="project-name" label={t.name} help={t.nameHint} error={problem || undefined}>
          <Input
            data-first=""
            value={name}
            maxLength={200}
            onChange={(e) => {
              setName(e.target.value);
              setProblem("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !busy) void save();
            }}
          />
        </Field>
        {apps.length > 0 ? (
          <Field id="project-app" label={t.app} help={t.appHelp}>
            <select className={selectClass} value={app} onChange={(e) => setApp(e.target.value)}>
              <option value="">{t.noApp}</option>
              {apps.map((a) => (
                <option key={a.slug} value={a.slug}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {project ? null : (
          <fieldset className="grid gap-1">
            <legend className="mb-1 text-sm">{t.states}</legend>
            {SETS.map((key) => (
              <label
                key={key}
                className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-hover has-[:checked]:bg-nav-on touch:min-h-tap"
              >
                <input
                  type="radio"
                  name="project-states"
                  className="mt-0.5 size-4 flex-none accent-primary"
                  checked={set === key}
                  onChange={() => setSet(key)}
                />
                <span className="grid text-sm">
                  <span className="font-medium">{t.sets[key]}</span>
                  <span className="text-text-2">{STATE_SETS[key].join(", ")}</span>
                </span>
              </label>
            ))}
            <p className="text-xs text-text-2">{t.statesHelp}</p>
          </fieldset>
        )}
      </DialogContent>
    </Dialog>
  );
}
