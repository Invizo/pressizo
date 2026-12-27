"use client";

import {
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  buttonClasses,
  controlClass,
  selectClass,
} from "@studio/ui";
import {
  checkComposition,
  textFor,
  type NetworkCheck,
  type Variants,
} from "@studio/networks/publishing/compose";
import { factsFromMedia } from "@studio/networks/media-check";
import { NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { keepText, takeText } from "./kept-text";
import { MediaField } from "./media-field";
import { PlainTextField } from "./plain-text-field";
import { composeText as t } from "../../lib/compose-text";
import { useReaderTime } from "../../lib/reader-time";
import type { AiUse } from "@studio/core/ai/catalogue";
import { NetworkMark } from "../accounts/network-mark";
import { AiAssist } from "../ai/ai-assist";
import { useAiChoice, type AiChoice } from "../ai/use-ai-choice";
import { useTextareaField } from "../ai/use-textarea-field";
import { NetworkPreview } from "./previews";

export type ComposeAccount = {
  id: string;
  network: NetworkId;
  name: string;
  handle: string | null;
  status: "connected" | "reconnect_needed";
  /** The queue of this account is stopped: a post is accepted but waits there. */
  paused?: boolean;
};
export type ComposeMedia = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
};
export type ComposeInitial = {
  id: string | null;
  mainText: string;
  link: string;
  mediaIds: string[];
  variants: Variants;
  accountIds: string[];
  firstComment?: string;
  shortLinks?: boolean;
  /** A time to start with, as a datetime-local value (from the calendar). */
  at?: string;
  /** What to tell the person about that time. */
  atNote?: string;
};

type Props = {
  csrfToken: string;
  memberId: string;
  accounts: ComposeAccount[];
  media: ComposeMedia[];
  /** The member may add files to the library, so they can do it from here. */
  canUpload: boolean;
  canSchedule: boolean;
  /** The member may connect accounts, so an empty list leads them to Accounts instead of to somebody else. */
  canAccounts: boolean;
  timeZone: string;
  /** The networks that get a first comment in this Studio. */
  commentNetworks?: readonly NetworkId[];
  /** Readers can open this Studio's address, so a short link leads somewhere. */
  shortLinksWork?: boolean;
  initial: ComposeInitial;
  /** null when the member's role lacks "use AI writing help": no AI controls are shown. */
  ai?: AiUse | null;
};

const NO_NETWORKS: readonly NetworkId[] = [];

type Problem = { network: string; message: string };

type Reply = { message?: string; id?: string; problems?: Problem[]; scheduledAt?: string | null };

async function send(path: string, csrf: string, body: unknown) {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrf },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
    const data = (await res.json().catch(() => ({}))) as Reply;
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { message: t.noNetwork } as Reply };
  }
}

/** The text with the part past the limit wrapped in <mark>. */
function WithOverflow({ text, from }: { text: string; from: number }) {
  return (
    <>
      {text.slice(Math.max(0, from - 24), from) ? (
        <span>
          {from > 24 ? "…" : ""}
          {text.slice(Math.max(0, from - 24), from)}
        </span>
      ) : null}
      <mark className="rounded-sm bg-crit-bg px-0.5 text-crit underline decoration-crit decoration-2 underline-offset-2">
        {text.slice(from)}
      </mark>
    </>
  );
}

/** The AI buttons for one textarea of the composer. A component of its own because the field hook cannot sit in a loop. */
function FieldAi({
  id,
  value,
  setValue,
  fieldLabel,
  csrfToken,
  ai,
  maxChars,
  testId,
}: {
  id: string;
  testId: string;
  value: string;
  setValue: (next: string) => void;
  fieldLabel: string;
  csrfToken: string;
  ai: AiChoice;
  maxChars?: number;
}) {
  const field = useTextareaField(id, value, setValue);
  return (
    <AiAssist
      csrfToken={csrfToken}
      ai={ai}
      fieldLabel={fieldLabel}
      field={field}
      maxChars={maxChars}
      testId={testId}
    />
  );
}

export function Composer({
  csrfToken,
  memberId,
  accounts,
  media: library,
  canUpload,
  canSchedule,
  canAccounts,
  timeZone,
  commentNetworks = NO_NETWORKS,
  shortLinksWork = false,
  initial,
  ai: aiAtStart = null,
}: Props) {
  const uid = useId();
  const ai = useAiChoice(csrfToken, aiAtStart);
  const [postId, setPostId] = useState<string | null>(initial.id);
  const [accountIds, setAccountIds] = useState<string[]>(initial.accountIds);
  const [mainText, setMainText] = useState(initial.mainText);
  const [link, setLink] = useState(initial.link);
  const [firstComment, setFirstComment] = useState(initial.firstComment ?? "");
  const [shortLinks, setShortLinks] = useState(initial.shortLinks ?? false);
  const [mediaIds, setMediaIds] = useState<string[]>(initial.mediaIds);
  const [variants, setVariants] = useState<Variants>(initial.variants);
  const [custom, setCustom] = useState<Partial<Record<NetworkId, boolean>>>(() =>
    Object.fromEntries(Object.keys(initial.variants).map((n) => [n, true])),
  );
  const [at, setAt] = useState(initial.at ?? "");
  const theirTime = useReaderTime(at, timeZone);
  const [busy, setBusy] = useState<null | "save" | "schedule" | "now" | "slot" | "approval">(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [showBlocked, setShowBlocked] = useState(false);
  const [uploaded, setUploaded] = useState<ComposeMedia[]>([]);

  // Back from Accounts: what was written before is put in the form again. After the first render, so that the server and
  // the browser draw the same page first.
  useEffect(() => {
    const kept = takeText(memberId, initial.id);
    if (!kept) return;
    setPostId(kept.id);
    setMainText(kept.mainText);
    setLink(kept.link);
    setFirstComment(kept.firstComment ?? "");
    setShortLinks(kept.shortLinks ?? false);
    setMediaIds(kept.mediaIds);
    setVariants(kept.variants);
    setCustom(Object.fromEntries(Object.keys(kept.variants).map((n) => [n, true])));
    if (kept.at) setAt(kept.at);
    if (kept.id && kept.id !== initial.id) window.history.replaceState(null, "", `/compose?post=${kept.id}`);
  }, [memberId, initial.id]);

  const chosen = accounts.filter((a) => accountIds.includes(a.id));
  const waitingAt = chosen.filter((a) => a.paused).map((a) => a.name);
  const networks = useMemo(() => [...new Set(chosen.map((a) => a.network))], [chosen]);
  const media = useMemo(() => [...uploaded, ...library], [uploaded, library]);
  // In the order they were chosen, which is the order they are sent in.
  const chosenMedia = mediaIds.flatMap((id) => media.find((m) => m.id === id) ?? []);
  const linkTrim = link.trim();
  const linkOk = linkTrim === "" || /^https?:\/\/\S+$/i.test(linkTrim);
  const effectiveVariants: Variants = useMemo(() => {
    const out: Variants = {};
    for (const n of Object.keys(variants) as NetworkId[]) {
      const v = variants[n];
      if (!v) continue;
      const { text, ...rest } = v;
      out[n] = custom[n] && text ? { ...rest, text } : rest;
    }
    return out;
  }, [variants, custom]);

  const check = useMemo(
    () =>
      checkComposition({
        networks,
        mainText,
        link: linkOk && linkTrim ? linkTrim : null,
        variants: effectiveVariants,
        media: chosenMedia.map(factsFromMedia),
        firstComment,
        commentNetworks,
      }),
    [networks, mainText, linkOk, linkTrim, effectiveVariants, chosenMedia, firstComment, commentNetworks],
  );
  const noComment = firstComment.trim()
    ? networks.filter((n) => !commentNetworks.includes(n)).map((n) => NETWORK_NAMES[n])
    : [];
  const problems: Problem[] = [...(linkOk ? [] : [{ network: "", message: t.linkBad }]), ...check.problems];
  const noAccount = accountIds.length === 0;
  const blocked = noAccount || problems.length > 0;

  // A spoken summary that follows the problems, after a short pause so typing is not read letter by letter.
  const summary =
    problems.length > 0
      ? problems.map((p) => p.message).join(" ")
      : networks.length > 0
        ? t.announceClear
        : "";
  const [announce, setAnnounce] = useState("");
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(() => setAnnounce(summary), 700);
    return () => clearTimeout(timer);
  }, [summary]);

  // A press on a send button without an account leads to the choice. Only there is the reason written.
  const accountsRef = useRef<HTMLFieldSetElement>(null);
  const [ledBack, setLedBack] = useState(0);
  useEffect(() => {
    const choice = accountsRef.current;
    if (ledBack === 0 || !choice) return;
    (choice.querySelector<HTMLElement>("input:enabled") ?? choice).focus({ preventScroll: true });
    (choice.querySelector('[role="alert"]') ?? choice).scrollIntoView({ block: "nearest" });
  }, [ledBack]);
  // With no account that could be chosen, the list itself says what to do.
  const askForAccount = showBlocked && noAccount && accounts.some((a) => a.status === "connected");

  const toggle = <T,>(list: T[], v: T): T[] =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  const setVariant = (n: NetworkId, patch: Partial<NonNullable<Variants[NetworkId]>>) =>
    setVariants((cur) => ({ ...cur, [n]: { ...cur[n], ...patch } }));

  const body = () => ({
    id: postId,
    mainText,
    link: linkTrim || null,
    mediaIds,
    variants: effectiveVariants,
    accountIds,
    firstComment: firstComment.trim() || null,
    shortLinks: shortLinks && shortLinksWork,
  });

  async function saveDraft(): Promise<string | null> {
    const r = await send("/api/social/posts", csrfToken, body());
    if (!r.ok) {
      setNotice({ tone: "error", text: r.data.message ?? t.failed });
      return null;
    }
    setPostId(r.data.id ?? null);
    return r.data.id ?? null;
  }

  async function onSave() {
    setBusy("save");
    setNotice(null);
    const id = await saveDraft();
    if (id) {
      setNotice({ tone: "ok", text: t.saved });
      window.history.replaceState(null, "", `/compose?post=${id}`);
    }
    setBusy(null);
  }

  async function onQueue(mode: "schedule" | "now" | "slot" | "approval") {
    if (blocked) {
      setShowBlocked(true);
      setNotice(noAccount ? null : { tone: "error", text: t.blockedSummary });
      if (noAccount) setLedBack((n) => n + 1);
      return;
    }
    if (mode === "schedule" && !at) {
      setNotice({ tone: "error", text: t.scheduleHelp });
      return;
    }
    setBusy(mode);
    setNotice(null);
    const id = await saveDraft();
    if (!id) return setBusy(null);
    const payload =
      mode === "slot"
        ? { slot: "next" }
        : { at: mode === "schedule" || (mode === "approval" && at) ? at : null };
    const r = await send(`/api/social/posts/${id}/queue`, csrfToken, payload);
    if (!r.ok) {
      setNotice({ tone: "error", text: r.data.message ?? t.failed });
      setBusy(null);
      return;
    }
    const shown = !canSchedule ? "approval" : mode === "now" ? "now" : "schedule";
    window.location.assign(`/compose?post=${id}&queued=${shown}`);
  }

  const inactive = blocked || busy !== null;

  return (
    <div data-wide className="@container">
      {/* Writing on the left, everything that is set for the post on the right. One column when there is no room. */}
      <div className="grid gap-5 @3xl:grid-cols-[minmax(0,1fr)_20rem] @3xl:grid-rows-[auto_1fr] @5xl:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="grid min-w-0 content-start gap-4 rounded-lg bg-surface p-4 shadow-card">
          <p className="sr-only" role="status" aria-live="polite" data-testid="composer-announcer">
            {announce}
          </p>
          <Field id={`${uid}-main`} label={t.mainLabel} help={t.mainHelp}>
            <PlainTextField
              id={`${uid}-main`}
              rows={11}
              value={mainText}
              onChange={setMainText}
              toolbarLabel={t.mainToolbar}
            />
          </Field>
          {ai ? (
            <FieldAi
              id={`${uid}-main`}
              testId="ai-main"
              value={mainText}
              setValue={setMainText}
              fieldLabel={t.mainLabel}
              csrfToken={csrfToken}
              ai={ai}
            />
          ) : null}
          <Field
            id={`${uid}-link`}
            label={t.linkLabel}
            help={t.linkHelp}
            error={linkOk ? undefined : t.linkBad}
          >
            <Input
              type="url"
              inputMode="url"
              autoComplete="off"
              value={link}
              onChange={(e) => setLink(e.target.value)}
            />
          </Field>
          <div className="grid gap-1">
            <label className="flex min-h-8 items-center gap-2 text-sm has-[:disabled]:text-text-2 touch:min-h-tap">
              <input
                type="checkbox"
                className="size-4 shrink-0"
                checked={shortLinks && shortLinksWork}
                disabled={!shortLinksWork}
                aria-describedby={`${uid}-short`}
                onChange={() => setShortLinks((on) => !on)}
              />
              {t.shortLinks}
            </label>
            <p id={`${uid}-short`} className="max-w-[70ch] text-xs text-text-2">
              {shortLinksWork ? t.shortLinksHelp : t.shortLinksOff}
            </p>
          </div>
          <Field id={`${uid}-comment`} label={t.commentLabel} help={t.commentHelp}>
            <PlainTextField
              id={`${uid}-comment`}
              rows={3}
              value={firstComment}
              onChange={setFirstComment}
              toolbarLabel={t.commentToolbar}
            />
          </Field>
          {noComment.length > 0 ? (
            <p
              role="status"
              className="rounded-md bg-warn-bg px-3 py-2 text-sm text-warn"
              data-testid="comment-left-out"
            >
              {t.commentLeftOut(noComment)}
            </p>
          ) : null}
        </div>

        <aside
          aria-label={t.settingsLabel}
          className="flex min-w-0 flex-col rounded-lg bg-surface shadow-card @3xl:row-span-2 @3xl:self-start @3xl:[@media(min-height:44rem)]:sticky @3xl:[@media(min-height:44rem)]:top-16 @3xl:[@media(min-height:44rem)]:max-h-[calc(100dvh-11.5rem)]"
        >
          <div className="min-h-0 flex-1 divide-y divide-border overflow-y-auto rounded-t-lg [&>*]:p-4">
            <div>
              <fieldset
                ref={accountsRef}
                tabIndex={-1}
                aria-describedby={askForAccount ? `${uid}-no-account` : undefined}
                className="grid min-w-0 scroll-mt-20 gap-2"
              >
                <legend className="mb-1 text-sm font-semibold text-text">{t.accountsLegend}</legend>
                <p className="text-xs text-text-2">{t.accountsHelp}</p>
                {askForAccount ? (
                  <p
                    id={`${uid}-no-account`}
                    role="alert"
                    className="scroll-mt-20 rounded-md bg-crit-bg px-3 py-2 text-sm font-medium text-crit"
                  >
                    {t.noAccountChosen}
                  </p>
                ) : null}
                {accounts.length === 0 ? (
                  <EmptyState
                    title={t.noAccountsTitle}
                    description={canAccounts ? t.noAccountsBody : t.noAccountsOthers}
                    action={
                      canAccounts ? (
                        <a
                          href="/accounts"
                          className={buttonClasses("primary")}
                          onClick={(e) => {
                            // In another tab this form stays open, so nothing has to be kept.
                            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                            keepText(memberId, {
                              id: postId,
                              mainText,
                              link,
                              mediaIds,
                              variants,
                              firstComment,
                              shortLinks,
                              at,
                            });
                          }}
                        >
                          {t.connectAccount}
                        </a>
                      ) : undefined
                    }
                  />
                ) : (
                  <ul className="-mx-2 grid gap-0.5">
                    {accounts.map((a) => {
                      const off = a.status !== "connected";
                      const id = `${uid}-acc-${a.id}`;
                      return (
                        <li key={a.id}>
                          <label
                            htmlFor={id}
                            className="flex min-h-11 items-start gap-2 rounded-md px-2 py-2 hover:bg-hover has-[:disabled]:cursor-not-allowed has-[:disabled]:text-text-2"
                          >
                            <input
                              id={id}
                              type="checkbox"
                              className="mt-0.5 size-4 shrink-0"
                              checked={accountIds.includes(a.id)}
                              disabled={off}
                              onChange={() => setAccountIds((c) => toggle(c, a.id))}
                            />
                            <span className="min-w-0 text-sm">
                              <span className="block truncate font-medium">{a.name}</span>
                              <span className="mt-0.5 flex items-center gap-1.5 text-xs text-text-2">
                                <NetworkMark network={a.network} size={14} />
                                <span className="truncate">
                                  {NETWORK_NAMES[a.network]}
                                  {a.handle ? ` ${a.handle}` : ""}
                                </span>
                              </span>
                              {off ? (
                                <span className="block text-xs text-crit">
                                  {canAccounts ? t.reconnectSelf : t.reconnect}
                                </span>
                              ) : a.paused ? (
                                <span className="block text-xs text-warn">{t.queuePaused}</span>
                              ) : null}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </fieldset>
            </div>

            <div>
              <MediaField
                id={`${uid}-m`}
                csrfToken={csrfToken}
                library={media}
                chosen={chosenMedia}
                canUpload={canUpload}
                onChoose={setMediaIds}
                onUploaded={(file) => setUploaded((list) => [file, ...list])}
              />
            </div>

            <section aria-labelledby={`${uid}-nets`} className="grid gap-3">
              <h2 id={`${uid}-nets`} className="text-sm font-semibold text-text">
                {t.networksHeading}
              </h2>
              {networks.length === 0 ? <p className="text-sm text-text-2">{t.networksEmpty}</p> : null}
              {networks.map((n) => {
                const c = check.byNetwork[n] as NetworkCheck;
                const name = NETWORK_NAMES[n];
                const own = !!custom[n];
                const ids = chosen.filter((a) => a.network === n);
                return (
                  <article
                    key={n}
                    className="grid gap-2 border-border not-first-of-type:border-t not-first-of-type:pt-3"
                    data-network={n}
                    aria-label={name}
                  >
                    <header className="flex items-start justify-between gap-2">
                      <h3 className="min-w-0 text-sm font-medium text-text">
                        <span className="flex items-center gap-1.5">
                          <NetworkMark network={n} size={14} />
                          {name}
                        </span>{" "}
                        <span className="block font-normal text-text-2">
                          {ids.map((a) => a.name).join(", ")}
                        </span>
                      </h3>
                      <span
                        data-testid={`counter-${n}`}
                        className={`flex-none rounded-md px-2 py-1 text-xs font-medium tabular-nums ${c.over ? "bg-crit-bg text-crit" : "bg-surface-2 text-text-2"}`}
                      >
                        <span className="sr-only">{name} characters: </span>
                        {t.counter(c.count, c.max)}
                      </span>
                    </header>

                    {c.problems.length > 0 ? (
                      <div>
                        <h4 className="text-xs font-semibold text-text">{t.needsHeading}</h4>
                        <ul className="mt-1 grid gap-1" data-testid={`needs-${n}`}>
                          {c.problems.map((p) => (
                            <li key={p} className="flex gap-2 text-xs font-medium text-crit">
                              <span aria-hidden="true">!</span>
                              <span>{p}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <div>
                        <Badge tone="ok">{t.ready}</Badge>
                      </div>
                    )}
                    {c.over && c.overflowFrom !== null ? (
                      <p
                        className="break-words rounded-md bg-surface-2 p-2 text-xs text-text"
                        data-testid={`over-${n}`}
                      >
                        <span className="mr-1 font-medium text-crit">{t.overLabel}:</span>
                        <WithOverflow text={c.text} from={c.overflowFrom} />
                      </p>
                    ) : null}

                    {c.comment ? (
                      <p
                        className={`text-xs tabular-nums ${c.comment.over ? "font-medium text-crit" : "text-text-2"}`}
                        data-testid={`comment-counter-${n}`}
                      >
                        {t.commentCount}: {t.counter(c.comment.count, c.comment.max)}
                      </p>
                    ) : null}

                    <label className="flex min-h-8 items-center gap-2 text-sm touch:min-h-tap">
                      <input
                        type="checkbox"
                        className="size-4 shrink-0"
                        checked={own}
                        onChange={() => setCustom((cur) => ({ ...cur, [n]: !cur[n] }))}
                      />
                      {t.versionToggle(name)}
                    </label>
                    {own ? (
                      <Field id={`${uid}-v-${n}`} label={t.versionLabel(name)}>
                        <PlainTextField
                          id={`${uid}-v-${n}`}
                          rows={5}
                          value={variants[n]?.text ?? textFor(n, mainText, {})}
                          onChange={(text) => setVariant(n, { text })}
                          toolbarLabel={t.versionToolbar(name)}
                        />
                      </Field>
                    ) : null}
                    {own && ai ? (
                      <FieldAi
                        id={`${uid}-v-${n}`}
                        testId={`ai-version-${n}`}
                        value={variants[n]?.text ?? textFor(n, mainText, {})}
                        setValue={(next) => setVariant(n, { text: next })}
                        fieldLabel={t.versionLabel(name)}
                        csrfToken={csrfToken}
                        ai={ai}
                        maxChars={c.max}
                      />
                    ) : null}
                    {n === "youtube" ? (
                      <div className="grid gap-3">
                        <Field
                          id={`${uid}-yt-title`}
                          label={t.titleLabel}
                          help={c.title ? t.counter(c.title.count, c.title.max) : undefined}
                        >
                          <Input
                            value={variants.youtube?.title ?? ""}
                            onChange={(e) => setVariant("youtube", { title: e.target.value })}
                          />
                        </Field>
                        <Field id={`${uid}-yt-privacy`} label={t.privacyLabel}>
                          <select
                            className={selectClass}
                            value={variants.youtube?.privacy ?? "private"}
                            onChange={(e) =>
                              setVariant("youtube", {
                                privacy: e.target.value as "public" | "unlisted" | "private",
                              })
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
                    ) : null}
                  </article>
                );
              })}
            </section>
          </div>

          <section
            aria-labelledby={`${uid}-send`}
            className="grid flex-none gap-3 border-t border-border p-4"
          >
            {notice ? (
              <p
                role={notice.tone === "error" ? "alert" : "status"}
                className={`rounded-md px-3 py-2 text-sm font-medium ${notice.tone === "error" ? "bg-crit-bg text-crit" : "bg-ok-bg text-ok"}`}
              >
                {notice.text}
              </p>
            ) : null}
            {showBlocked && problems.length > 0 ? (
              <ul className="grid gap-1 text-sm text-crit" data-testid="blocked-list">
                {problems.map((p) => (
                  <li key={`${p.network}-${p.message}`}>{p.message}</li>
                ))}
              </ul>
            ) : null}
            <div className="flex items-center justify-between gap-2">
              <h2 id={`${uid}-send`} className="text-sm font-semibold text-text">
                {t.sendHeading}
              </h2>
              <Button onClick={onSave} disabled={busy !== null || (noAccount && mainText.trim() === "")}>
                {busy === "save" ? t.saving : t.saveDraft}
              </Button>
            </div>
            <div className="grid gap-1">
              {initial.atNote ? (
                <p className="text-xs text-text-2" data-testid="composer-day-note">
                  {initial.atNote}
                </p>
              ) : null}
              <label htmlFor={`${uid}-at`} className="text-sm text-text">
                {t.scheduleLabel(timeZone)}
              </label>
              <input
                id={`${uid}-at`}
                type="datetime-local"
                value={at}
                onChange={(e) => setAt(e.target.value)}
                aria-describedby={theirTime ? `${uid}-at-theirs` : undefined}
                className={`${controlClass} touch:min-h-tap`}
              />
              {theirTime ? (
                <p id={`${uid}-at-theirs`} className="text-xs text-text-2">
                  {theirTime}
                </p>
              ) : null}
            </div>
            {waitingAt.length > 0 ? (
              <div className="rounded-md bg-warn-bg px-3 py-2 text-sm text-warn" data-testid="paused-note">
                <p className="[overflow-wrap:anywhere]">{t.pausedNote(waitingAt)}</p>
                {canAccounts ? (
                  <a href="/queue" className="inline-flex min-h-tap items-center underline">
                    {t.pausedLink}
                  </a>
                ) : (
                  <p>{t.pausedOthers}</p>
                )}
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="primary"
                className="col-span-2"
                aria-disabled={inactive}
                onClick={() => onQueue(canSchedule ? "schedule" : "approval")}
              >
                {canSchedule ? t.schedule : t.sendForApproval}
              </Button>
              {canSchedule ? (
                <Button aria-disabled={inactive} onClick={() => onQueue("now")}>
                  {t.publishNow}
                </Button>
              ) : null}
              <Button
                className={canSchedule ? undefined : "col-span-2"}
                aria-disabled={inactive}
                onClick={() => onQueue("slot")}
              >
                {t.nextFreeSlot}
              </Button>
            </div>
            {!canSchedule ? <p className="text-xs text-text-2">{t.approvalHelp}</p> : null}
            {networks.length > 0 ? (
              <a
                href={`#${uid}-preview`}
                className="inline-flex min-h-tap items-center text-sm text-link underline @3xl:hidden"
              >
                {t.previewJump}
              </a>
            ) : null}
          </section>
        </aside>

        <section
          id={`${uid}-preview`}
          aria-labelledby={`${uid}-preview-h`}
          className="grid min-w-0 scroll-mt-16 content-start gap-3"
        >
          <h2 id={`${uid}-preview-h`} className="text-sm font-semibold text-text">
            {t.previewHeading}
          </h2>
          {networks.length === 0 ? (
            <p className="text-sm text-text-2">{t.previewEmpty}</p>
          ) : (
            <div className="grid items-start gap-4 @5xl:grid-cols-2">
              {networks.map((n) => (
                <NetworkPreview
                  key={n}
                  network={n}
                  check={check.byNetwork[n] as NetworkCheck}
                  accountName={chosen.find((a) => a.network === n)?.name ?? ""}
                  link={linkOk ? linkTrim : ""}
                  media={chosenMedia}
                  title={variants.youtube?.title ?? ""}
                  comment={check.byNetwork[n]?.comment ? firstComment.trim() : ""}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
