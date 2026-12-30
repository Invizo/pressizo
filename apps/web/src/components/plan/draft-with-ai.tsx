"use client";

import { SEARCH_DESCRIPTION_MAX } from "@studio/core/blog/seo";
import { parseBlogDraft } from "@studio/core/plan/blog-draft";
import { IDEA_TEXT_MAX, parseOutline, splitOutline, withOutline } from "@studio/core/plan/outline";
import { dayTitle, monthTitle } from "@studio/core/plan/periods";
import { NETWORK_LIMITS } from "@studio/networks/adapters/limits";
import { NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import { Button, Field, Input, Textarea, selectClass } from "@studio/ui";
import { useEffect, useId, useRef, useState } from "react";
import { draftText as t, planText } from "../../lib/plan-text";
import { NotConnected } from "../ai/ai-assist";
import type { AiChoice } from "../ai/use-ai-choice";
import { PlainTextField } from "../compose/plain-text-field";
import { Choice, choiceRow, Choices } from "../forms/choice";
import { askAi, SendRow, Waiting, WhatIsSent } from "./ask-ai";
import { draftRequest, skillsFor, type DraftIdea, type DraftTarget, type SkillOption } from "./draft-model";
import { IdeaEditor } from "./idea-editor";
import { edited, OutlineEditor, type EditedPoint } from "./outline-editor";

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
  targets: DraftTarget[];
  context: DraftContext;
  busy: boolean;
  /** Saves the draft; null when it was refused, with the reason already on screen. */
  save: (target: DraftTarget, body: unknown) => Promise<SavedDraft | null>;
  /** Saves the outline as the end of the idea's own text. */
  keepOutline: (text: string) => void;
  onSaved: (saved: SavedDraft) => void;
  onClose: () => void;
};

/** The two steps a request is sent from, and where stopping it or trying again returns to. */
type From = "review" | "outline";
type Step =
  | { name: From; stopped?: boolean }
  | { name: "sending"; from: From }
  | { name: "error"; from: From; message: string }
  | { name: "result"; from: From; title: string; description: string; text: string };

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
 * Writes the post of one idea with the member's own AI key: an outline to change first, or the full text at once.
 * The answer is checked here, then kept as a draft or given the planned time. Every step waits for its own button.
 */
export function DraftWithAi({ idea, targets, context, busy, save, keepOutline, onSaved, onClose }: Props) {
  const uid = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const abort = useRef<AbortController | null>(null);
  const shownFirst = useRef(true);
  const [points, setPoints] = useState<EditedPoint[]>(() => edited(splitOutline(idea.text).outline));
  const [ask, setAsk] = useState<"outline" | "full">("outline");
  const [target, setTarget] = useState<DraftTarget>(targets[0]!);
  const [skillId, setSkillId] = useState(idea.skillId ?? "");
  const [instruction, setInstruction] = useState("");
  const [accountIds, setAccountIds] = useState<string[]>(() =>
    context.accounts
      .filter((a) => a.connected && idea.appSlug !== null && a.apps.includes(idea.appSlug))
      .map((a) => a.id),
  );
  const [schedule, setSchedule] = useState(false);
  const [refusal, setRefusal] = useState("");
  const [step, setStep] = useState<Step>({ name: points.length > 0 ? "outline" : "review" });

  // Each step starts at its heading, so the keyboard and a screen reader follow along. The first belongs to the page.
  useEffect(() => {
    if (shownFirst.current) shownFirst.current = false;
    else heading.current?.focus();
  }, [step.name]);
  useEffect(() => () => abort.current?.abort(), []);

  const { provider } = context.ai;
  const blog = target === "blog_post";
  const skills = skillsFor(context.skills, blog ? "blog" : "social", idea.appSlug);
  const chosen = context.accounts.filter((a) => accountIds.includes(a.id));
  const networks = [...new Set(chosen.map((a) => a.network))];
  const written = points.filter((p) => p.heading.trim());
  const requestFrom = (from: From) =>
    draftRequest({
      idea,
      target,
      outline: from === "review" && ask === "outline",
      points: from === "outline" ? written : undefined,
      skill: skills.find((s) => s.id === skillId)?.instructions,
      instruction,
      networks,
    });
  const maySchedule = blog ? context.mayPublish.blog : true;
  const approval = !blog && !context.mayPublish.social;
  const canSchedule = maySchedule && (blog || accountIds.length > 0);
  const scheduling = schedule && canSchedule;

  function changePoints(next: EditedPoint[]) {
    setPoints(next);
    setRefusal("");
  }

  async function send(from: From) {
    if (from === "outline" && written.length === 0) return setRefusal(t.outlineEmpty);
    setRefusal("");
    setStep({ name: "sending", from });
    const controller = new AbortController();
    abort.current = controller;
    const answer = await askAi(context.csrfToken, context.ai, requestFrom(from).body, controller.signal);
    if ("stopped" in answer) return;
    if ("refused" in answer) return setStep({ name: "error", from, message: answer.refused });
    if (from === "review" && ask === "outline") {
      const outline = parseOutline(answer.suggestion);
      if (outline.length === 0) return setStep({ name: "error", from, message: t.outlineUnreadable });
      setPoints(edited(outline));
      return setStep({ name: "outline" });
    }
    if (blog) {
      const draft = parseBlogDraft(answer.suggestion);
      setStep({ name: "result", from, title: draft.title, description: draft.description, text: draft.body });
    } else setStep({ name: "result", from, title: "", description: "", text: answer.suggestion.trim() });
  }

  function keepForLater() {
    if (written.length === 0) return setRefusal(t.outlineEmpty);
    const text = withOutline(idea.text, written);
    if (text.length > IDEA_TEXT_MAX) return setRefusal(t.outlineLong(text.length, IDEA_TEXT_MAX));
    keepOutline(text);
  }

  async function keep() {
    if (step.name !== "result") return;
    const draft = blog
      ? { title: step.title.trim(), description: step.description.trim(), body: step.text }
      : { text: step.text, accountIds };
    const saved = await save(target, { draft, schedule: scheduling });
    if (saved) onSaved(saved);
  }

  if (!provider) return <NotConnected mayConnect={context.ai.mayConnect} onClose={onClose} />;

  const title = {
    review: t.heading,
    outline: t.outlineHeading,
    sending: t.heading,
    error: t.errorHeading,
    result: t.resultHeading,
  }[step.name];

  const settings = (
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
    </>
  );
  const stopped =
    "stopped" in step && step.stopped ? (
      <p role="status" className="text-sm text-text-2">
        {t.stopped}
      </p>
    ) : null;

  return (
    <section
      aria-labelledby={`${uid}-h`}
      data-testid="draft-with-ai"
      className="@container grid gap-4 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id={`${uid}-h`} ref={heading} tabIndex={-1} className="w-fit text-md font-strong outline-offset-2">
        {title}
      </h2>

      {step.name === "review" ? (
        <>
          {stopped}
          <Choices legend={t.askLegend}>
            <div className="grid gap-2 @xl:grid-cols-2">
              {(["outline", "full"] as const).map((x) => (
                <div
                  key={x}
                  className="rounded-md border border-border px-3 py-1.5 has-[:checked]:border-text-2 has-[:checked]:bg-neutral-bg"
                >
                  <Choice
                    name={`${uid}-ask`}
                    checked={ask === x}
                    onChange={() => setAsk(x)}
                    label={t.asks[x].label}
                    help={t.asks[x].help}
                  />
                </div>
              ))}
            </div>
          </Choices>
          {settings}
          <WhatIsSent provider={provider} team={context.ai.team} shown={requestFrom("review").shown} />
          <SendRow
            ai={context.ai}
            label={t.send}
            onSend={() => void send("review")}
            note={t.nothingPublished}
          />
        </>
      ) : null}

      {step.name === "outline" ? (
        <>
          {stopped}
          <p className="max-w-[75ch] text-sm text-text-2">{t.outlineIntro}</p>
          <OutlineEditor points={points} onChange={changePoints} />
          <div className="grid gap-4 border-t border-border pt-4">{settings}</div>
          <WhatIsSent provider={provider} team={context.ai.team} shown={requestFrom("outline").shown} />
          {refusal ? (
            <p role="alert" className="text-sm font-medium text-crit">
              {refusal}
            </p>
          ) : null}
          <SendRow ai={context.ai} label={t.writeFromOutline} onSend={() => void send("outline")}>
            <Button disabled={busy} onClick={keepForLater}>
              {t.keepOutline}
            </Button>
            <Button variant="plain" disabled={busy} onClick={() => setStep({ name: "review" })}>
              {t.startAgain}
            </Button>
          </SendRow>
        </>
      ) : null}

      {step.name === "sending" ? (
        <Waiting
          provider={provider}
          onStop={() => {
            abort.current?.abort();
            setStep({ name: step.from, stopped: true });
          }}
        />
      ) : null}

      {step.name === "error" ? (
        <>
          <p role="alert" className="text-sm">
            {step.message}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => setStep({ name: step.from })}>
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
            <Button disabled={busy} onClick={() => setStep({ name: step.from })}>
              {step.from === "outline" ? t.backToOutline : t.startAgain}
            </Button>
            <Button variant="plain" disabled={busy} onClick={onClose}>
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
