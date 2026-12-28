"use client";

import { Button } from "@studio/ui";
import { useRef, useState } from "react";
import { queueText as t } from "../../lib/queue-text";
import { DuplicateButton } from "./duplicate-button";
import { PostMeta, type MetaAccount } from "./post-meta";
import { QueueNotice, useQueueCall, type Call } from "./use-queue-call";

export type BoardDraft = {
  id: string;
  /** The start of the text, not all of it. */
  text: string;
  author: string;
  changedLabel: string;
  accounts: MetaAccount[];
};

const linkClass = "inline-flex min-h-8 items-center text-sm text-link underline touch:min-h-tap";

/**
 * The drafts a member may open. Its result line sits here and not at the top of the page: the list is below the
 * queues, where a message at the top would be out of view.
 */
export function DraftsSection({ csrfToken, drafts }: { csrfToken: string; drafts: BoardDraft[] }) {
  const { busy, notice, call } = useQueueCall(csrfToken);
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <section
      id="drafts"
      aria-labelledby="drafts-h"
      data-testid="drafts"
      className="grid gap-3 rounded-lg bg-surface p-4 shadow-card"
    >
      <div>
        <h2 ref={heading} tabIndex={-1} id="drafts-h" className="text-md font-strong outline-none">
          {t.draftsHeading}
        </h2>
        <p className="text-sm text-text-2">{drafts.length === 0 ? t.draftsEmpty : t.draftsHelp}</p>
      </div>
      <QueueNotice notice={notice} testId="drafts-notice" />
      {drafts.length === 0 ? (
        <div>
          <a href="/compose" className={linkClass}>
            {t.writePost}
          </a>
        </div>
      ) : (
        <ul className="-mb-3 divide-y divide-border border-t border-border">
          {drafts.map((d) => (
            <DraftRow
              key={d.id}
              draft={d}
              csrfToken={csrfToken}
              busy={busy !== null}
              call={call}
              onAnswered={() => heading.current?.focus()}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function DraftRow({
  draft,
  csrfToken,
  busy,
  call,
  onAnswered,
}: {
  draft: BoardDraft;
  csrfToken: string;
  busy: boolean;
  call: Call;
  /** Moves focus to the heading, next to the result: the row may be far down the list, or gone. */
  onAnswered: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [asked, setAsked] = useState(false);
  return (
    <li className="grid gap-1.5 py-3" data-testid="draft-item">
      <p className="max-w-[75ch] text-md text-text [overflow-wrap:anywhere]">{draft.text || t.noText}</p>
      <PostMeta
        accounts={draft.accounts}
        noAccounts={t.noAccountChosen}
        facts={[t.by(draft.author || "unknown"), t.lastChanged(draft.changedLabel)]}
      />
      {confirming ? (
        <div key="ask" className="flex flex-wrap items-center gap-2">
          <p className="basis-full text-sm font-medium text-text">{t.deleteDraftQuestion}</p>
          <Button autoFocus disabled={busy} onClick={() => setConfirming(false)}>
            {t.keepDraft}
          </Button>
          <Button
            variant="critical"
            disabled={busy}
            onClick={async () => {
              await call(`delete-${draft.id}`, "DELETE", `/api/social/posts/${draft.id}`, {}, t.done.deleted);
              setAsked(false);
              setConfirming(false);
              onAnswered();
            }}
          >
            {t.deleteDraftConfirm}
          </Button>
        </div>
      ) : (
        <div key="act" className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <a href={`/compose?post=${draft.id}`} className={linkClass}>
            {t.openDraft}
          </a>
          <DuplicateButton variant="plain" csrfToken={csrfToken} postId={draft.id} />
          <Button
            variant="plain"
            autoFocus={asked}
            disabled={busy}
            onClick={() => {
              setAsked(true);
              setConfirming(true);
            }}
          >
            {t.deleteDraft}
          </Button>
        </div>
      )}
    </li>
  );
}
