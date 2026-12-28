"use client";

import { Button, CheckIcon, CloseIcon, Field, Input, PlusIcon, cn, selectClass } from "@studio/ui";
import {
  cutToFit,
  splitThread,
  THREAD_NETWORKS,
  MAX_THREAD,
  type Issue,
  type NetworkCheck,
} from "@studio/networks/publishing/compose";
import { MEDIA_LIMITS, NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import { useState, type ReactNode } from "react";
import { composeText as t } from "../../lib/compose-text";
import { NetworkMark } from "../accounts/network-mark";
import type { ComposeAccount, ComposeMedia } from "./composer";
import { withText, withVariant, type Draft } from "./draft";
import { PostCard } from "./post-card";
import { isVideo } from "./post-files";
import { PostText, type ReportTools } from "./post-text";

/** Lines a reader sees before the text is folded. The networks do not promise it, so the words say "about". */
const FOLD: Partial<Record<NetworkId, number>> = { linkedin: 3, instagram: 2 };

export const previewTextId = (n: NetworkId) => `compose-text-${n}`;

/** Changes the post and offers a way back for the parts it touched. */
export type Undoable = (
  message: string,
  touched: { network?: NetworkId; keys?: (keyof Draft)[] },
  change: (draft: Draft) => Draft,
) => void;

type Fix = { label: string; run: () => void };

type Props = {
  network: NetworkId;
  draft: Draft;
  check: NetworkCheck;
  /** What is wrong; empty while nothing is written yet. */
  issues: Issue[];
  accounts: ComposeAccount[];
  /** All files of the post, also the ones this network does not get. */
  files: ComposeMedia[];
  link: string;
  /** This Studio may answer its own posts there, which a thread needs. */
  canThread: boolean;
  setDraft: (change: (draft: Draft) => Draft) => void;
  undoable: Undoable;
  report: ReportTools;
  onAddFile: () => void;
  onGoTo: (field: "text" | "comment") => void;
  onPaste?: (files: File[]) => void;
  /** Writing help for this network's text, when the member may use it. */
  help?: (id: string, value: string, setValue: (text: string) => void, max: number) => ReactNode;
};

/** A network's post as it will look, and the place where it is changed for that network alone. */
export function Preview({
  network: n,
  draft,
  check,
  issues,
  accounts,
  files,
  link,
  canThread,
  setDraft,
  undoable,
  report,
  onAddFile,
  onGoTo,
  onPaste,
  help,
}: Props) {
  const name = NETWORK_NAMES[n];
  const own = draft.variants[n] ?? {};
  const value = own.text ?? draft.mainText;
  const parts = THREAD_NETWORKS.includes(n) ? (own.thread ?? []) : [];
  const left = files.filter((f) => own.leaveOut?.includes(f.id));
  const sent = files.filter((f) => !own.leaveOut?.includes(f.id));
  const [folds, setFolds] = useState(false);
  const [helping, setHelping] = useState(false);
  const textId = previewTextId(n);
  const focus = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus());
  const setThread = (d: Draft, thread: string[]) =>
    withVariant(d, n, { thread: thread.length > 0 ? thread : undefined });
  // The check counts only the parts that have words, the fields count all of them.
  const written = parts.flatMap((p, i) => (p.trim() ? [i] : []));
  const partId = (i: number) => `${textId}-part-${i + 2}`;

  const leaveOut = (some: ComposeMedia[], label: string): Fix => ({
    label,
    run: () => {
      undoable(t.fix.leftOut(name), { network: n }, (d) =>
        withVariant(d, n, {
          leaveOut: [...(d.variants[n]?.leaveOut ?? []), ...some.map((f) => f.id)],
        }),
      );
      focus(textId);
    },
  });

  function fixesOf(issue: Issue): Fix[] {
    const pictures = sent.filter((f) => !isVideo(f));
    const videos = sent.filter(isVideo);
    switch (issue.kind) {
      case "text": {
        const cut = cutToFit(n, value, link || null);
        const room = parts.length < MAX_THREAD;
        return [
          ...(cut
            ? [
                {
                  label: t.fix.cut[cut.at],
                  run: () => {
                    undoable(t.fix.cutDone(name), { network: n }, (d) => withText(d, n, cut.text));
                    focus(textId);
                  },
                },
              ]
            : []),
          ...(canThread && room
            ? [
                {
                  label: parts.length > 0 ? t.fix.threadRest : t.fix.thread,
                  run: () => {
                    const [first = "", ...rest] = splitThread(n, value, link || null);
                    undoable(t.fix.threadDone(name), { network: n }, (d) =>
                      setThread(withText(d, n, first), [...rest, ...parts]),
                    );
                    focus(textId);
                  },
                },
              ]
            : []),
        ];
      }
      case "thread": {
        const i = written[(issue.part ?? 0) - 2];
        const long = i === undefined ? undefined : parts[i];
        if (i === undefined || long === undefined) return [];
        return [
          {
            label: t.fix.threadSplit,
            run: () => {
              undoable(t.fix.threadDone(name), { network: n }, (d) =>
                setThread(d, [...parts.slice(0, i), ...splitThread(n, long, null), ...parts.slice(i + 1)]),
              );
              focus(partId(i));
            },
          },
        ];
      }
      case "empty":
        return [{ label: t.fix.write, run: () => onGoTo("text") }];
      case "hashtags":
        return [{ label: t.fix.write, run: () => focus(textId) }];
      case "title":
        return [{ label: t.fix.title, run: () => focus(`${textId}-title`) }];
      case "comment":
        return [{ label: t.fix.comment, run: () => onGoTo("comment") }];
      case "media": {
        if (issue.code === "media_required")
          return [{ label: n === "youtube" ? t.fix.addVideo : t.fix.addPicture, run: onAddFile }];
        if (issue.code === "mixed_media")
          return [
            leaveOut(videos, t.fix.leaveOutVideo),
            leaveOut(pictures, t.fix.leaveOutPictures(pictures.length)),
          ];
        if (issue.code === "too_many_files") {
          const { image, video } = MEDIA_LIMITS[n];
          const most = image && pictures.length > image.maxPerPost ? image.maxPerPost : 0;
          return most
            ? [leaveOut(pictures.slice(most), t.fix.onlyFirst(most))]
            : [leaveOut(videos.slice(video?.maxPerPost ?? 0), t.fix.onlyFirst(video?.maxPerPost ?? 1))];
        }
        const file = sent.find((f) => f.id === issue.fileId);
        return file ? [leaveOut([file], t.fix.leaveOut)] : [];
      }
    }
  }

  const setText = (text: string) => setDraft((d) => withText(d, n, text));
  const behind =
    own.text !== undefined && draft.startedFrom[n] !== undefined && draft.startedFrom[n] !== draft.mainText;
  const picture = sent.find((f) => !isVideo(f));
  const cropped =
    n === "instagram" &&
    !!picture?.width &&
    !!picture.height &&
    Math.abs(picture.width / picture.height - 0.8) >= 0.01;
  const linkButton = "font-medium text-link underline underline-offset-2 touch:min-h-tap";
  const first = accounts[0]!;

  return (
    <section
      id={`compose-preview-${n}`}
      aria-label={t.previewLabel(name)}
      data-testid={`preview-${n}`}
      data-network={n}
      className="grid min-w-0 max-w-[500px] grid-cols-[minmax(0,1fr)] gap-2 scroll-mt-32"
    >
      <header className="flex min-w-0 items-center gap-2">
        <NetworkMark network={n} size={15} />
        <h3 className="text-sm font-strong">{name}</h3>
        <span className="min-w-0 truncate text-xs text-text-2">{accounts.map((a) => a.name).join(", ")}</span>
        <span
          data-testid={`counter-${n}`}
          className={cn(
            "ml-auto flex-none text-xs tabular-nums",
            check.over ? "font-strong text-crit" : "text-text-2",
          )}
        >
          {t.counter(check.count, check.max)}
          <span className="sr-only"> {t.characters}</span>
        </span>
      </header>

      {issues.length > 0 ? (
        <div className="grid gap-2.5 rounded-md bg-crit-bg px-3 py-2.5 text-xs text-crit" data-fix>
          <ul className="grid gap-2.5" data-testid={`needs-${n}`}>
            {issues.map((issue) => (
              <li key={issue.message} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <p className="flex-[1_1_11rem] font-medium">{issue.message}</p>
                <div className="flex flex-wrap gap-1.5">
                  {fixesOf(issue).map((fix) => (
                    <Button key={fix.label} className="text-text" onClick={fix.run}>
                      {fix.label}
                    </Button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          {MEDIA_LIMITS[n].requiresMedia ? (
            <div>
              <Button
                className="text-text"
                onClick={() =>
                  undoable(t.fix.networkGone(name), { keys: ["accountIds"] }, (d) => ({
                    ...d,
                    accountIds: d.accountIds.filter((id) => !accounts.some((a) => a.id === id)),
                  }))
                }
              >
                {t.fix.noNetwork(name)}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <PostCard
        network={n}
        name={first.name}
        handle={first.handle}
        files={sent}
        srcOf={(f, small) => `/api/media/${f.id}/file${small ? "?size=thumb" : ""}`}
        link={link}
        comment={check.comment ? draft.firstComment?.trim() : null}
        title={
          n === "youtube" ? (
            <div className="mb-2 grid gap-2.5 text-sm">
              <Field
                id={`${textId}-title`}
                label={t.titleLabel}
                help={check.title ? t.counter(check.title.count, check.title.max) : undefined}
              >
                <Input
                  value={own.title ?? ""}
                  onChange={(e) => setDraft((d) => withVariant(d, n, { title: e.target.value }))}
                />
              </Field>
              <Field id={`${textId}-privacy`} label={t.privacyLabel}>
                <select
                  className={selectClass}
                  value={own.privacy ?? "private"}
                  onChange={(e) =>
                    setDraft((d) =>
                      withVariant(d, n, { privacy: e.target.value as "public" | "unlisted" | "private" }),
                    )
                  }
                >
                  {(["private", "unlisted", "public"] as const).map((p) => (
                    <option key={p} value={p}>
                      {t.privacy[p]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          ) : null
        }
        text={
          <PostText
            id={textId}
            label={t.versionLabel(name)}
            value={value}
            onChange={setText}
            placeholder={t.versionPlaceholder}
            padding="px-1.5 py-1"
            className="-mx-1.5 mt-1.5 text-md hover:bg-hover focus-within:bg-transparent touch:text-base"
            overflowFrom={check.over ? overflowIn(value, check) : null}
            foldAfter={FOLD[n]}
            onFold={setFolds}
            markTestId={`over-${n}`}
            report={report}
            onFiles={onPaste}
            describedBy={`${textId}-state`}
            // Left empty, the network gets the shared text, so the field shows it again.
            onBlur={() => own.text !== undefined && !own.text.trim() && setText(draft.mainText)}
          />
        }
        thread={parts.map((part, i) => {
          const c = check.thread[written.indexOf(i)];
          return (
            <div key={i}>
              <div className="flex items-center justify-between gap-2">
                <span
                  className={cn("text-xs tabular-nums", c?.over ? "font-strong text-crit" : "text-text-2")}
                >
                  {i + 2}/{parts.length + 1}
                  {c ? `, ${t.counter(c.count, c.max)}` : ""}
                </span>
                <Button
                  variant="plain"
                  size="icon"
                  aria-label={t.thread.remove(i + 2)}
                  onClick={() => {
                    undoable(t.thread.removed, { network: n }, (d) =>
                      setThread(
                        d,
                        parts.filter((_, at) => at !== i),
                      ),
                    );
                    focus(i === 0 ? textId : partId(i - 1));
                  }}
                >
                  <CloseIcon size={14} />
                </Button>
              </div>
              <PostText
                id={partId(i)}
                label={t.thread.part(name, i + 2)}
                value={part}
                onChange={(text) =>
                  setDraft((d) =>
                    setThread(
                      d,
                      (d.variants[n]?.thread ?? []).map((p, at) => (at === i ? text : p)),
                    ),
                  )
                }
                placeholder={t.thread.placeholder}
                padding="px-1.5 py-1"
                className="-mx-1.5 text-md hover:bg-hover focus-within:bg-transparent touch:text-base"
                overflowFrom={c?.overflowFrom ?? null}
                report={report}
              />
            </div>
          );
        })}
      />

      <div id={`${textId}-state`} className="grid justify-items-start gap-1 text-xs text-text-2">
        <p>
          {own.text === undefined
            ? t.versionShared(name)
            : own.text.trim()
              ? t.versionOwn(name)
              : t.versionEmpty(name)}
          {behind ? ` ${t.versionBehind}` : ""}
        </p>
        {folds ? <p>{t.fold}</p> : null}
        {cropped ? <p data-testid="ig-crop-note">{t.igCrop(picture.width!, picture.height!)}</p> : null}
        {left.length > 0 ? <p>{t.filesLeftOut(left.length)}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs empty:hidden">
        {own.text !== undefined ? (
          <button
            type="button"
            className={linkButton}
            onClick={() => {
              undoable(t.versionIsBack(name), { network: n }, (d) => withText(d, n, d.mainText));
              focus(textId);
            }}
          >
            {t.versionBack}
          </button>
        ) : null}
        {left.length > 0 ? (
          <button
            type="button"
            className={linkButton}
            onClick={() => {
              undoable(t.filesAreBack(name), { network: n }, (d) =>
                withVariant(d, n, { leaveOut: undefined }),
              );
              focus(textId);
            }}
          >
            {t.filesPutBack}
          </button>
        ) : null}
        {canThread && parts.length < MAX_THREAD && value.trim() ? (
          <button
            type="button"
            className={cn(linkButton, "inline-flex items-center gap-1")}
            onClick={() => {
              setDraft((d) => setThread(d, [...(d.variants[n]?.thread ?? []), ""]));
              focus(partId(parts.length));
            }}
          >
            <PlusIcon size={13} />
            {t.thread.add}
          </button>
        ) : null}
        {help ? (
          <button
            type="button"
            className={linkButton}
            aria-expanded={helping}
            aria-label={t.versionHelp(name)}
            onClick={() => setHelping((on) => !on)}
          >
            {t.writingHelp}
          </button>
        ) : null}
      </div>
      {help && helping ? (
        <div className="rounded-md bg-surface p-3 shadow-card">{help(textId, value, setText, check.max)}</div>
      ) : null}
    </section>
  );
}

/** The check cuts the text the network gets. While its own version is empty, that is not the text in the field. */
const overflowIn = (value: string, check: NetworkCheck) => (value === check.text ? check.overflowFrom : null);

/** One button per network that leads to its preview and says whether something is left to do there. */
export function PreviewIndex({
  networks,
  found,
  onGo,
}: {
  networks: NetworkId[];
  /** Null while nothing is written yet, so there is nothing to judge. */
  found: Partial<Record<NetworkId, number>> | null;
  onGo: (network: NetworkId) => void;
}) {
  return (
    <div className="mb-3.5 flex min-h-8 flex-wrap items-center gap-x-1.5 gap-y-1">
      <h2 id="compose-previews" className="mr-2 text-md font-strong">
        {t.previewsHeading}
      </h2>
      {found
        ? networks.map((n) => {
            const count = found[n] ?? 0;
            return (
              <button
                key={n}
                type="button"
                onClick={() => onGo(n)}
                className={cn(
                  "inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs font-medium touch:min-h-tap",
                  count > 0
                    ? "bg-crit-bg text-crit hover:underline"
                    : "text-text-2 hover:bg-hover hover:text-text active:bg-pressed",
                )}
              >
                <NetworkMark network={n} size={13} />
                {NETWORK_NAMES[n]}
                {count > 0 ? (
                  `: ${t.previewToFix(count)}`
                ) : (
                  <>
                    <CheckIcon size={14} className="text-ok" />
                    <span className="sr-only">{t.previewReady}</span>
                  </>
                )}
              </button>
            );
          })
        : null}
    </div>
  );
}
