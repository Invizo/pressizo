"use client";

import { dayTitle, monthTitle } from "@studio/core/plan/periods";
import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { draftText, planText as t } from "../../lib/plan-text";
import type { AiChoice } from "../ai/use-ai-choice";
import { AppSquare } from "./app-square";
import { draftTargets, type May } from "./draft-model";
import { DraftWithAi, savedNotice, type DraftContext } from "./draft-with-ai";
import { PostLinks, type Call, type Done, type IdeaItem } from "./idea-panel";

/**
 * The screen that writes a post from one idea. The idea stays in view on the left, the work is on the right, because
 * a draft is judged against the idea it came from.
 */
export function Writer({
  idea,
  can,
  context,
  back,
  busy,
  call,
  refused,
  notice,
  onBack,
  onDone,
}: {
  idea: IdeaItem;
  can: May;
  context: DraftContext<AiChoice>;
  /** The address of the plan this came from. */
  back: string;
  busy: boolean;
  call: Call;
  refused: (reason: string) => void;
  notice: ReactNode;
  onBack: () => void;
  onDone: Done;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  // The plan was replaced by this screen, so the keyboard and a screen reader start at its title.
  useEffect(() => title.current?.focus(), []);
  const targets = draftTargets(idea, can);
  const month = idea.plannedFor ? monthTitle(idea.plannedFor.slice(0, 7)) : t.noMonth;
  const facts = [
    [t.kindLabel, t.kinds[idea.kind]],
    [
      draftText.plannedLabel,
      idea.plannedFor && idea.plannedFor.length > 7 ? `${dayTitle(idea.plannedFor)} ${month}` : month,
    ],
    ...(idea.topics.length > 0 ? [[t.topicsShort, idea.topics.join(", ")]] : []),
  ];
  return (
    <div data-testid="writer">
      <a
        href={back}
        className="inline-flex min-h-7 items-center text-sm text-link underline touch:min-h-tap"
        onClick={(e: MouseEvent) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          onBack();
        }}
      >
        {t.backToPlan}
      </a>
      <h1
        ref={title}
        tabIndex={-1}
        className="mb-4 mt-1 w-fit max-w-full text-lg font-strong tracking-tight outline-offset-2 [overflow-wrap:anywhere]"
      >
        {idea.title}
      </h1>
      {notice}
      <div className="@container">
        <div className="grid items-start gap-6 @4xl:grid-cols-[18rem_minmax(0,1fr)]">
          <section aria-labelledby="writer-idea" className="grid min-w-0 gap-3">
            <h2 id="writer-idea" className="text-sm font-strong">
              {draftText.ideaHeading}
            </h2>
            <p className="flex items-center gap-2 text-sm">
              <AppSquare app={idea.appSlug} />
              {idea.appName ?? t.noApp}
            </p>
            {/* The server renders this from Markdown with raw HTML switched off. */}
            <div
              className="idea-text max-w-[75ch] text-sm text-text"
              dangerouslySetInnerHTML={{ __html: idea.html }}
            />
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-border pt-3 text-xs">
              {facts.map(([name, value]) => (
                <div key={name} className="contents">
                  <dt className="text-text-2">{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <PostLinks idea={idea} />
          </section>
          {targets.length > 0 ? (
            <DraftWithAi
              idea={idea}
              targets={targets}
              context={context}
              busy={busy}
              save={(target, body) =>
                call(
                  `ai-${idea.id}`,
                  "POST",
                  `/api/ideas/${idea.id}/${target === "blog_post" ? "to-post" : "to-social"}`,
                  body,
                  refused,
                )
              }
              keepOutline={async (text) => {
                if (await call(`outline-${idea.id}`, "PATCH", `/api/ideas/${idea.id}`, { text }, refused))
                  onDone(draftText.outlineKept);
              }}
              onSaved={(saved) => {
                const { tone, text } = savedNotice(saved);
                onDone(text, tone);
              }}
              onClose={onBack}
            />
          ) : (
            <p className="max-w-[75ch] text-sm">{draftText.allWritten}</p>
          )}
        </div>
      </div>
    </div>
  );
}
