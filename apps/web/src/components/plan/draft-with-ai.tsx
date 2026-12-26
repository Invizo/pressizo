"use client";

import { AI_PROVIDERS } from "@studio/core/ai/catalogue";
import type { PlanAction } from "@studio/core/ai/instructions";
import { SEARCH_DESCRIPTION_MAX } from "@studio/core/blog/seo";
import { parseBlogDraft } from "@studio/core/plan/blog-draft";
import { dayTitle, monthTitle } from "@studio/core/plan/periods";
import { NETWORK_LIMITS } from "@studio/networks/adapters/limits";
import { NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import { Button, Field, Input, Textarea, selectClass } from "@studio/ui";
import { useEffect, useId, useRef, useState } from "react";
import { aiText } from "../../lib/ai-text";
import { draftText as t, planText } from "../../lib/plan-text";
import { NotConnected } from "../ai/ai-assist";
import { ModelPicker } from "../ai/model-picker";
import type { AiChoice } from "../ai/use-ai-choice";
import { PlainTextField } from "../compose/plain-text-field";
import { Choice, choiceRow, Choices } from "../forms/choice";
import { draftRequest, skillsFor, type DraftIdea, type SkillOption } from "./draft-model";
import { IdeaEditor } from "./idea-editor";

export type PlanAccount = {
  id: string;
  network: NetworkId;
  name: string;
  handle: string | null;
  connected: boolean;
  apps: string[];
};

export type DraftContext<Ai = AiChoice> = {
  csrfToken: string;
  /** The provider and model the member uses; the page passes null for one who may not use AI writing help. */
  ai: Ai;
  skills: SkillOption[];
  accounts: PlanAccount[];
  /** May make blog posts visible, and may schedule social posts without approval. */
  mayPublish: { blog: boolean; social: boolean };
};

export type SavedDraft = { id?: string; scheduled?: string; waiting?: boolean; notScheduled?: string };

type Props = {
  idea: DraftIdea & { plannedFor: string | null; skillId: string | null };
  targets: PlanAction[];
  context: DraftContext;
  busy: boolean;
  /** Saves the draft; null when it was refused, with the reason already on screen. */
  save: (target: PlanAction, body: unknown) => Promise<SavedDraft | null>;
  onSaved: (saved: SavedDraft) => void;
  onClose: () => void;
};

type Step =
  | { name: "review" }
  | { name: "sending" }
  | { name: "error"; message: string }
  | { name: "result"; title: string; description: string; text: string };

const box =
  "max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-hover p-2 text-xs [overflow-wrap:anywhere]";

function plannedWhen(plannedFor: string | null): string | null {
  if (!plannedFor) return null;
  const month = monthTitle(plannedFor.slice(0, 7));
  return plannedFor.length > 7 ? t.onDay(`${dayTitle(plannedFor)} ${month}`) : t.inMonth(month);
}

export function savedNotice(r: SavedDraft): { tone: "ok" | "warn"; text: string } {
  if (r.notScheduled) return { tone: "warn", text: t.notScheduled(r.notScheduled) };
  if (!r.scheduled) return { tone: "ok", text: t.savedDraft };
  return { tone: "ok", text: r.waiting ? t.waiting(r.scheduled) : t.scheduled(r.scheduled) };
}

/**
 * Drafts the post of one idea with the member's own AI key: choose what to follow, read exactly what is sent, check
 * the answer, then keep it as a draft or give it the planned time. Every step waits for its own button.
 */
export function DraftWithAi({ idea, targets, context, busy, save, onSaved, onClose }: Props) {
  const uid = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [target, setTarget] = useState<PlanAction>(targets[0]!);
  const [skillId, setSkillId] = useState(idea.skillId ?? "");
  const [instruction, setInstruction] = useState("");
  const [accountIds, setAccountIds] = useState<string[]>(() =>
    context.accounts
      .filter((a) => a.connected && idea.appSlug !== null && a.apps.includes(idea.appSlug))
      .map((a) => a.id),
  );
  const [schedule, setSchedule] = useState(false);
  const [step, setStep] = useState<Step>({ name: "review" });

  // Each step starts at its heading, so the keyboard and a screen reader follow along.
  useEffect(() => heading.current?.focus(), [step.name]);
  useEffect(() => () => abort.current?.abort(), []);

  const { provider, model } = context.ai;
  const blog = target === "blog_post";
  const skills = skillsFor(context.skills, blog ? "blog" : "social", idea.appSlug);
  const chosen = context.accounts.filter((a) => accountIds.includes(a.id));
  const networks = [...new Set(chosen.map((a) => a.network))];
  const { body, shown } = draftRequest({
    idea,
    target,
    skill: skills.find((s) => s.id === skillId)?.instructions,
    instruction,
    networks,
  });
  const maySchedule = blog ? context.mayPublish.blog : true;
  const approval = !blog && !context.mayPublish.social;
  const canSchedule = maySchedule && (blog || accountIds.length > 0);
  const scheduling = schedule && canSchedule;

  async function send() {
    setStep({ name: "sending" });
    const controller = new AbortController();
    abort.current = controller;
    try {
      const res = await fetch("/api/ai/suggest", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": context.csrfToken },
        body: JSON.stringify({ ...body, provider, model }),
        credentials: "same-origin",
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as { suggestion?: string; message?: string };
      if (!res.ok || !data.suggestion) {
        setStep({ name: "error", message: data.message ?? aiText.noNetwork });
      } else if (blog) {
        const draft = parseBlogDraft(data.suggestion);
        setStep({ name: "result", title: draft.title, description: draft.description, text: draft.body });
      } else setStep({ name: "result", title: "", description: "", text: data.suggestion.trim() });
    } catch {
      if (!controller.signal.aborted) setStep({ name: "error", message: aiText.noNetwork });
    }
  }

  async function keep() {
    if (step.name !== "result") return;
    const draft = blog
      ? { title: step.title.trim(), description: step.description.trim(), body: step.text }
      : { text: step.text, accountIds };
    const saved = await save(target, { draft, schedule: scheduling });
    if (saved) onSaved(saved);
  }

  if (!provider) return <NotConnected onClose={onClose} />;

  const title = step.name === "result" ? t.resultHeading : step.name === "error" ? t.errorHeading : t.heading;
  return (
    <section
      aria-labelledby={`${uid}-h`}
      data-testid="draft-with-ai"
      className="grid gap-4 rounded-md border border-border bg-surface p-4"
    >
      <h4 id={`${uid}-h`} ref={heading} tabIndex={-1} className="text-sm font-strong outline-offset-2">
        {title}
      </h4>

      {step.name === "review" ? (
        <>
          {targets.length > 1 ? (
            <Choices legend={t.targetLegend}>
              <div className="flex flex-wrap gap-x-5">
                {targets.map((x) => (
                  <Choice
                    key={x}
                    name={`${uid}-target`}
                    checked={target === x}
                    onChange={() => setTarget(x)}
                    label={t.targets[x]}
                  />
                ))}
              </div>
            </Choices>
          ) : null}
          {blog ? null : (
            <Accounts
              accounts={context.accounts}
              chosen={accountIds}
              toggle={(id) => setAccountIds((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))}
            />
          )}
          <div className="grid items-start gap-3 @2xl:grid-cols-2">
            {skills.length > 0 ? (
              <Field id={`${uid}-skill`} label={planText.skillLabel}>
                <select
                  className={selectClass}
                  value={skills.some((s) => s.id === skillId) ? skillId : ""}
                  onChange={(e) => setSkillId(e.target.value)}
                >
                  <option value="">{planText.noSkill}</option>
                  {skills.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
            <Field id={`${uid}-own`} label={t.instructionLabel} help={t.instructionHelp}>
              <Textarea
                rows={2}
                maxLength={1000}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
              />
            </Field>
          </div>
          <div className="grid gap-2">
            <p className="text-sm">{t.sentHeading(AI_PROVIDERS[provider].name)}</p>
            <div className="grid gap-1">
              <p className="text-xs font-medium">{t.sentInstruction}</p>
              <pre data-testid="draft-sent-instruction" tabIndex={0} className={box}>
                {shown.instruction}
              </pre>
            </div>
            <div className="grid gap-1">
              <p className="text-xs font-medium">{t.sentText}</p>
              <pre data-testid="draft-sent-text" tabIndex={0} className={box}>
                {shown.text}
              </pre>
            </div>
          </div>
          <div className="grid gap-1.5">
            <div className="flex flex-wrap gap-2">
              <ModelPicker ai={context.ai} modal />
              <Button variant="primary" onClick={send} disabled={!model}>
                {t.send}
              </Button>
              <Button onClick={onClose}>{t.cancel}</Button>
            </div>
            {context.ai.error ? (
              <p role="alert" className="text-xs font-medium text-crit">
                {aiText.modelNotSaved(context.ai.error)}
              </p>
            ) : model ? null : (
              <p className="text-xs text-text-2">{aiText.modelNeeded}</p>
            )}
          </div>
        </>
      ) : null}

      {step.name === "sending" ? (
        <>
          <p role="status" className="text-sm">
            {t.sending(AI_PROVIDERS[provider].name)}
          </p>
          <div>
            <Button
              onClick={() => {
                abort.current?.abort();
                setStep({ name: "review" });
              }}
            >
              {t.cancel}
            </Button>
          </div>
        </>
      ) : null}

      {step.name === "error" ? (
        <>
          <p role="alert" className="text-sm">
            {step.message}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => setStep({ name: "review" })}>
              {t.tryAgain}
            </Button>
            <Button onClick={onClose}>{t.cancel}</Button>
          </div>
        </>
      ) : null}

      {step.name === "result" ? (
        <>
          <p className="max-w-[75ch] text-sm text-text-2">{t.resultIntro}</p>
          {blog ? (
            <>
              <Field id={`${uid}-title`} label={t.titleLabel}>
                <Input
                  value={step.title}
                  maxLength={200}
                  onChange={(e) => setStep({ ...step, title: e.target.value })}
                />
              </Field>
              <Field
                id={`${uid}-description`}
                label={t.descriptionLabel}
                help={
                  <span
                    className={
                      step.description.trim().length > SEARCH_DESCRIPTION_MAX ? "text-crit" : undefined
                    }
                  >
                    {t.descriptionHelp(step.description.trim().length)}
                  </span>
                }
              >
                <Textarea
                  rows={2}
                  value={step.description}
                  onChange={(e) => setStep({ ...step, description: e.target.value })}
                />
              </Field>
              <IdeaEditor
                id={`${uid}-body`}
                holds="post"
                label={t.bodyLabel}
                toolbarLabel={t.bodyToolbar}
                value={step.text}
                onChange={(text) => setStep((s) => (s.name === "result" ? { ...s, text } : s))}
              />
            </>
          ) : (
            <div className="grid gap-1">
              <label htmlFor={`${uid}-text`} className="w-fit text-sm">
                {t.bodyLabel}
              </label>
              <PlainTextField
                id={`${uid}-text`}
                toolbarLabel={t.socialToolbar}
                aria-describedby={`${uid}-counts`}
                value={step.text}
                onChange={(text) => setStep({ ...step, text })}
              />
              <Counts id={`${uid}-counts`} text={step.text} networks={networks} />
            </div>
          )}
          {maySchedule ? (
            <Choices legend={t.whenLegend}>
              <Choice
                name={`${uid}-when`}
                checked={!scheduling}
                onChange={() => setSchedule(false)}
                label={t.keepDraft}
                help={t.keepDraftHelp}
              />
              <Choice
                name={`${uid}-when`}
                checked={scheduling}
                disabled={!canSchedule}
                onChange={() => setSchedule(true)}
                label={approval ? t.sendForApproval : t.schedule}
                help={canSchedule ? t.scheduleHelp(plannedWhen(idea.plannedFor)) : t.accountsHelp}
              />
            </Choices>
          ) : (
            <p className="text-sm text-text-2">{t.mayNotPublish}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={busy || !step.text.trim()} onClick={keep}>
              {busy ? t.saving : scheduling ? (approval ? t.saveApproval : t.saveSchedule) : t.saveDraft}
            </Button>
            <Button disabled={busy} onClick={onClose}>
              {t.discard}
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );
}

function Accounts({
  accounts,
  chosen,
  toggle,
}: {
  accounts: PlanAccount[];
  chosen: string[];
  toggle: (id: string) => void;
}) {
  const uid = useId();
  return (
    <Choices legend={t.accountsLegend}>
      <p className="text-xs text-text-2">{accounts.length > 0 ? t.accountsHelp : t.noAccounts}</p>
      <div className="flex flex-wrap gap-x-5">
        {accounts.map((a) => (
          <label key={a.id} htmlFor={`${uid}-${a.id}`} className={choiceRow}>
            <input
              id={`${uid}-${a.id}`}
              type="checkbox"
              className="mt-0.5 size-4 shrink-0"
              checked={chosen.includes(a.id)}
              disabled={!a.connected}
              onChange={() => toggle(a.id)}
            />
            <span className="min-w-0">
              {a.name}
              <span className="block text-xs text-text-2">
                {[NETWORK_NAMES[a.network], a.handle, a.connected ? "" : t.reconnect]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          </label>
        ))}
      </div>
    </Choices>
  );
}

function Counts({ id, text, networks }: { id: string; text: string; networks: NetworkId[] }) {
  return (
    <p id={id} className="flex flex-wrap gap-x-4 text-xs text-text-2">
      {networks.map((n) => {
        const { count, max } = NETWORK_LIMITS[n].text;
        const used = count(text, null);
        return (
          <span key={n} className={used > max ? "font-medium text-crit" : undefined}>
            {NETWORK_NAMES[n]}: {t.count(used, max)}
          </span>
        );
      })}
    </p>
  );
}
