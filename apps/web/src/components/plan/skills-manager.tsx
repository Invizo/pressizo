"use client";

import { AI_LIMITS } from "@studio/core/ai/instructions";
import type { PlanKind } from "@studio/core/plan/access";
import { parseSkillFile } from "@studio/core/plan/skill-file";
import { renderSkill, skillExcerpt } from "@studio/core/plan/skill-text";
import { Button, EmptyState, Field, Input, selectClass } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { planText, skillText as t } from "../../lib/plan-text";
import { MarkdownField } from "../editor/markdown-field";
import type { SkillOption } from "./draft-model";

type SkillDraft = { name: string; instructions: string; kind: PlanKind; app: string };
type App = { slug: string; name: string };
type Notice = { tone: "ok" | "error"; text: string } | null;

const bodyOf = (d: SkillDraft) => ({
  name: d.name,
  instructions: d.instructions,
  kind: d.kind,
  appSlug: d.app || null,
});

/** Adds, changes and deletes writing skills. */
export function SkillsManager({
  csrfToken,
  kinds,
  apps,
  skills,
}: {
  csrfToken: string;
  kinds: PlanKind[];
  apps: App[];
  skills: SkillOption[];
}) {
  const uid = useId();
  const router = useRouter();
  const empty: SkillDraft = { name: "", instructions: "", kind: kinds.at(-1) ?? "both", app: "" };
  const [draft, setDraft] = useState(empty);
  /** Counts the saved skills, so the next one starts in an editor of its own: on Write, with nothing to undo. */
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  async function call(method: "POST" | "PATCH" | "DELETE", path: string, body: unknown, done: string) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(path, {
        method,
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(body),
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      setNotice(
        res.ok ? { tone: "ok", text: done } : { tone: "error", text: data.message ?? planText.failed },
      );
      if (res.ok) router.refresh();
      return res.ok;
    } catch {
      setNotice({ tone: "error", text: planText.noNetwork });
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-wide className="@container grid gap-6">
      <p
        role={notice?.tone === "error" ? "alert" : "status"}
        aria-live="polite"
        data-testid="skill-notice"
        className={
          notice
            ? `sticky top-16 z-20 rounded-md px-3 py-2 text-sm font-medium shadow-pop ${notice.tone === "error" ? "bg-crit-bg text-crit" : "bg-ok-bg text-ok"}`
            : "sr-only"
        }
      >
        {notice?.text ?? ""}
      </p>

      <form
        aria-labelledby={`${uid}-add`}
        className="grid gap-4 rounded-lg bg-surface p-4 shadow-card"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!(await call("POST", "/api/skills", bodyOf(draft), t.saved))) return;
          setDraft(empty);
          setRound((n) => n + 1);
        }}
      >
        <h2 id={`${uid}-add`} className="text-md font-strong">
          {t.addHeading}
        </h2>
        <SkillFields
          key={round}
          draft={draft}
          set={(patch) => setDraft((d) => ({ ...d, ...patch }))}
          kinds={kinds}
          apps={apps}
          onProblem={(text) => setNotice({ tone: "error", text })}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? t.saving : t.save}
          </Button>
          <Button
            disabled={busy}
            onClick={() =>
              setDraft((d) => ({ ...d, name: t.exampleName, instructions: t.exampleInstructions }))
            }
          >
            {t.example}
          </Button>
        </div>
      </form>

      <section aria-labelledby={`${uid}-list`} className="grid gap-3">
        <h2 id={`${uid}-list`} className="text-md font-strong">
          {t.listHeading}
        </h2>
        {skills.length === 0 ? (
          <EmptyState title={t.emptyTitle} description={t.emptyBody} />
        ) : (
          <ul className="divide-y divide-border rounded-lg bg-surface px-4 py-1 shadow-card">
            {skills.map((s) => (
              <SkillRow
                key={s.id}
                skill={s}
                kinds={kinds}
                apps={apps}
                busy={busy}
                call={call}
                onProblem={(text) => setNotice({ tone: "error", text })}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function SkillRow({
  skill: s,
  kinds,
  apps,
  busy,
  call,
  onProblem,
}: {
  skill: SkillOption;
  kinds: PlanKind[];
  apps: App[];
  busy: boolean;
  call: (method: "PATCH" | "DELETE", path: string, body: unknown, done: string) => Promise<boolean>;
  onProblem: (text: string) => void;
}) {
  const [draft, setDraft] = useState<SkillDraft | null>(null);
  const [confirming, setConfirming] = useState(false);
  const path = `/api/skills/${s.id}`;
  if (draft)
    return (
      <li className="grid gap-4 py-3" data-testid="skill">
        <SkillFields
          draft={draft}
          set={(patch) => setDraft((d) => d && { ...d, ...patch })}
          kinds={kinds}
          apps={apps}
          onProblem={onProblem}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            disabled={busy}
            onClick={async () => {
              if (await call("PATCH", path, bodyOf(draft), t.changed)) setDraft(null);
            }}
          >
            {t.saveChanges}
          </Button>
          <Button onClick={() => setDraft(null)}>{t.cancel}</Button>
        </div>
      </li>
    );
  const app = s.appSlug ? (apps.find((a) => a.slug === s.appSlug)?.name ?? s.appSlug) : t.allApps;
  return (
    <li className="grid gap-1.5 py-3" data-testid="skill">
      <h3 className="text-sm font-strong [overflow-wrap:anywhere]">{s.name}</h3>
      <p className="text-xs text-text-2">
        {planText.kinds[s.kind]} · {app}
      </p>
      <p className="line-clamp-3 max-w-[75ch] whitespace-pre-line text-sm text-text-2 [overflow-wrap:anywhere]">
        {skillExcerpt(s.instructions)}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={busy}
          aria-label={`${t.edit} ${s.name}`}
          onClick={() =>
            setDraft({ name: s.name, instructions: s.instructions, kind: s.kind, app: s.appSlug ?? "" })
          }
        >
          {t.edit}
        </Button>
        {confirming ? (
          <>
            <Button variant="critical" disabled={busy} onClick={() => call("DELETE", path, {}, t.deleted)}>
              {t.confirmDelete}
            </Button>
            <Button onClick={() => setConfirming(false)}>{t.cancel}</Button>
            <span className="text-xs text-text-2">{t.deleteNote}</span>
          </>
        ) : (
          <Button
            variant="plain"
            disabled={busy}
            aria-label={`${t.delete} ${s.name}`}
            onClick={() => setConfirming(true)}
          >
            {t.delete}
          </Button>
        )}
      </div>
    </li>
  );
}

function SkillFields({
  draft,
  set,
  kinds,
  apps,
  onProblem,
}: {
  draft: SkillDraft;
  set: (patch: Partial<SkillDraft>) => void;
  kinds: PlanKind[];
  apps: App[];
  onProblem: (text: string) => void;
}) {
  const uid = useId();
  const max = AI_LIMITS.skillChars;

  async function fill(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    // Four bytes is the most one character takes, so anything larger is too long whatever it holds.
    if (file.size > max * 4) return onProblem(t.fileLong(max));
    const content = await file.text().catch(() => null);
    if (content === null || content.includes("\u0000") || content.includes("\uFFFD"))
      return onProblem(t.fileBad);
    const skill = parseSkillFile(file.name, content);
    if (skill.instructions.length > max) return onProblem(t.fileLong(max));
    set({ name: skill.name.slice(0, 60), instructions: skill.instructions });
  }

  return (
    <div className="grid items-start gap-4 @3xl:grid-cols-[20rem_minmax(0,1fr)]">
      <div className="grid gap-3">
        <Field id={`${uid}-name`} label={t.nameLabel} help={t.nameHelp}>
          <Input maxLength={60} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field id={`${uid}-kind`} label={t.kindLabel}>
          <select
            className={selectClass}
            value={draft.kind}
            onChange={(e) => set({ kind: e.target.value as PlanKind })}
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {planText.kinds[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field id={`${uid}-app`} label={t.appLabel}>
          <select className={selectClass} value={draft.app} onChange={(e) => set({ app: e.target.value })}>
            <option value="">{t.allApps}</option>
            {apps.map((a) => (
              <option key={a.slug} value={a.slug}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field id={`${uid}-file`} label={t.fileLabel} help={t.fileHelp}>
          <input
            type="file"
            accept=".md,.markdown,.txt,text/plain,text/markdown"
            className="block w-full min-w-0 text-sm file:mr-3 file:min-h-8 touch:file:min-h-tap file:cursor-pointer file:rounded-md file:border file:border-border-strong file:bg-surface file:px-3 file:text-xs file:font-medium file:text-text"
            onChange={(e) => void fill(e.currentTarget)}
          />
        </Field>
      </div>
      <Field
        id={`${uid}-instructions`}
        label={t.instructionsLabel}
        help={t.instructionsHelp(draft.instructions.length, max)}
      >
        <MarkdownField
          maxLength={max}
          value={draft.instructions}
          onChange={(instructions) => set({ instructions })}
          render={renderSkill}
        />
      </Field>
    </div>
  );
}
