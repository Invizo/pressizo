"use client";

import type { PlanKind } from "@studio/core/plan/access";
import { parseIdeaList, type SuggestedIdea } from "@studio/core/plan/outline";
import { Button, Field, selectClass, Textarea } from "@studio/ui";
import { useEffect, useId, useRef, useState } from "react";
import { planText, suggestText as t } from "../../lib/plan-text";
import { NotConnected } from "../ai/ai-assist";
import type { AiChoice } from "../ai/use-ai-choice";
import { choiceRow, Choices } from "../forms/choice";
import { askAi, SendRow, Waiting, WhatIsSent } from "./ask-ai";
import { ideaListRequest } from "./draft-model";
import { Refusal } from "./idea-panel";

/** What was asked and what came back. The page keeps it, so closing the panel does not lose a paid answer. */
export type Suggesting = {
  theme: string;
  app: string;
  kind: PlanKind;
  found: (SuggestedIdea & { keep: boolean })[] | null;
};

/** Asks the member's AI key for ideas about one theme, and adds the ones they tick to the plan. */
export function SuggestIdeas({
  csrfToken,
  ai,
  apps,
  kinds,
  asked,
  change,
  adding,
  refusal,
  setRefusal,
  onAdd,
  onClose,
}: {
  csrfToken: string;
  ai: AiChoice;
  apps: { slug: string; name: string }[];
  kinds: PlanKind[];
  asked: Suggesting;
  change: (patch: Partial<Suggesting>) => void;
  adding: boolean;
  refusal: string;
  setRefusal: (reason: string) => void;
  onAdd: (ideas: SuggestedIdea[]) => void;
  onClose: () => void;
}) {
  const uid = useId();
  const [waiting, setWaiting] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const theme = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => () => abort.current?.abort(), []);
  // The answer replaces the form, so the keyboard and a screen reader move to it. A request that was stopped or
  // refused brings the form back, and they start at the theme again.
  const { found } = asked;
  const arrived = found !== null;
  useEffect(() => {
    if (waiting) return;
    if (arrived) list.current?.focus();
    else theme.current?.focus();
  }, [arrived, waiting]);

  const { provider } = ai;
  if (!provider) return <NotConnected mayConnect={ai.mayConnect} onClose={onClose} />;

  const app = apps.find((a) => a.slug === asked.app) ?? null;
  const request = ideaListRequest({ theme: asked.theme, kind: asked.kind, app });

  async function send() {
    if (!asked.theme.trim()) {
      setRefusal(t.themeNeeded);
      return theme.current?.focus();
    }
    setRefusal("");
    setWaiting(true);
    const controller = new AbortController();
    abort.current = controller;
    const answer = await askAi(csrfToken, ai, request.body, controller.signal);
    if ("stopped" in answer) return;
    setWaiting(false);
    if ("refused" in answer) return setRefusal(answer.refused);
    const ideas = parseIdeaList(answer.suggestion);
    if (ideas.length === 0) return setRefusal(t.unreadable);
    change({ found: ideas.map((i) => ({ ...i, keep: false })) });
  }

  if (waiting)
    return (
      <div className="grid gap-4 p-4" data-testid="suggest-ideas">
        <Waiting
          provider={provider}
          onStop={() => {
            abort.current?.abort();
            setWaiting(false);
          }}
        />
      </div>
    );

  if (found) {
    const kept = found.filter((i) => i.keep);
    return (
      <div
        ref={list}
        tabIndex={-1}
        className="grid gap-4 p-4 outline-offset-[-2px]"
        data-testid="suggest-ideas"
      >
        <Choices legend={t.keepLegend}>
          <ul className="grid">
            {found.map((i, n) => (
              <li key={i.title} className="border-b border-border py-1 last:border-b-0">
                <label htmlFor={`${uid}-${n}`} className={choiceRow}>
                  <input
                    id={`${uid}-${n}`}
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0"
                    checked={i.keep}
                    disabled={adding}
                    onChange={() =>
                      change({ found: found.map((x) => (x === i ? { ...x, keep: !x.keep } : x)) })
                    }
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="font-medium">{i.title}</span>
                    {i.note ? <span className="block text-xs text-text-2">{i.note}</span> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </Choices>
        <Refusal reason={refusal} />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            disabled={adding || kept.length === 0}
            onClick={() => onAdd(kept.map(({ title, note }) => ({ title, note })))}
          >
            {adding ? planText.saving : t.add(kept.length)}
          </Button>
          <Button
            disabled={adding}
            onClick={() => {
              setRefusal("");
              change({ found: null });
            }}
          >
            {t.again}
          </Button>
        </div>
      </div>
    );
  }

  const set = (patch: Partial<Suggesting>) => {
    change(patch);
    setRefusal("");
  };
  return (
    <div className="grid gap-4 p-4" data-testid="suggest-ideas">
      <Field id={`${uid}-theme`} label={t.themeLabel} help={t.themeHelp}>
        <Textarea
          ref={theme}
          rows={3}
          maxLength={500}
          value={asked.theme}
          onChange={(e) => set({ theme: e.target.value })}
        />
      </Field>
      <Field id={`${uid}-app`} label={planText.appLabel}>
        <select className={selectClass} value={asked.app} onChange={(e) => set({ app: e.target.value })}>
          <option value="">{planText.noApp}</option>
          {apps.map((a) => (
            <option key={a.slug} value={a.slug}>
              {a.name}
            </option>
          ))}
        </select>
      </Field>
      {kinds.length > 1 ? (
        <Field id={`${uid}-kind`} label={planText.kindLabel}>
          <select
            className={selectClass}
            value={asked.kind}
            onChange={(e) => set({ kind: e.target.value as PlanKind })}
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {planText.kinds[k]}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <WhatIsSent provider={provider} team={ai.team} shown={request.shown} />
      <Refusal reason={refusal} />
      <SendRow ai={ai} modal label={t.send} onSend={() => void send()} />
    </div>
  );
}
