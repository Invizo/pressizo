"use client";

import {
  AlertIcon,
  BulletListIcon,
  Button,
  CloseIcon,
  ComposeIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmojiIcon,
  Input,
  LinkIcon,
  MoreIcon,
  NumberListIcon,
  PlusIcon,
  RedoIcon,
  UndoIcon,
  cn,
  useToast,
} from "@studio/ui";
import type { AiUse } from "@studio/core/ai/catalogue";
import { fromLocalInput } from "@studio/core/blog/time";
import { factsFromMedia } from "@studio/networks/media-check";
import { NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import { checkComposition, THREAD_NETWORKS, type Variants } from "@studio/networks/publishing/compose";
import type { ShareAnswer } from "@studio/networks/publishing/share";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { composeText as t } from "../../lib/compose-text";
import { uploadImage } from "../../lib/upload-image";
import { AiAssist } from "../ai/ai-assist";
import { useAiChoice, type AiChoice } from "../ai/use-ai-choice";
import { useTextareaField } from "../ai/use-textarea-field";
import { EditorToolbar } from "../editor/editor-toolbar";
import {
  bodyOf,
  isEmpty,
  isWorthKeeping,
  linkIsBad,
  linkOf,
  withFiles,
  withoutFile,
  type Draft,
} from "./draft";
import { keepText, takeText } from "./kept-text";
import { PostFiles } from "./post-files";
import { PostText, type ReportTools, type TextTools } from "./post-text";
import { PostTo } from "./post-to";
import { Preview, PreviewIndex, previewTextId, type Undoable } from "./previews";
import { ClientAnswers, duplicatePost, ShareDialog } from "./share-dialog";
import { useAutosave, type SaveState } from "./use-autosave";
import { usePostingTimes, WhenChoice, type When } from "./when";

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
  description?: string;
};
export type ComposeInitial = {
  id: string | null;
  /** The state of the stored draft this page was made from. */
  revision?: string | null;
  mainText: string;
  link: string;
  mediaIds: string[];
  variants: Variants;
  accountIds: string[];
  firstComment?: string;
  shortLinks?: boolean;
  /** A time to start with, as a datetime-local value (from the calendar). */
  at?: string;
  /** What to tell the person before they start: an approver's note, that time, or a copy that goes without something. */
  notes?: { id: "review" | "day" | "copy"; text: string }[];
  /** When the open page for a client ends, and what clients said. */
  openUntil?: string | null;
  answers?: ShareAnswer[];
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
const MAIN = "compose-main";
const LINK = "compose-link";
const COMMENT = "compose-comment";
const TAKEN_KINDS = ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4"];

const focusOn = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus());

function startOf(initial: ComposeInitial, accounts: ComposeAccount[], media: ComposeMedia[]): Draft {
  return {
    // An account or a file that is gone cannot be sent, and the Studio would refuse to store it again.
    accountIds: initial.accountIds.filter((id) => accounts.some((a) => a.id === id)),
    mediaIds: initial.mediaIds.filter((id) => media.some((m) => m.id === id)),
    mainText: initial.mainText,
    link: initial.link || null,
    firstComment: initial.firstComment || null,
    shortLinks: initial.shortLinks ?? false,
    variants: initial.variants,
    startedFrom: {},
  };
}

/** The AI buttons for one text of the composer. A component of its own because the field hook cannot sit in a loop. */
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
  const toast = useToast();
  const ai = useAiChoice(csrfToken, aiAtStart);
  const [draft, setDraft] = useState<Draft>(() => startOf(initial, accounts, library));
  const [when, setWhen] = useState<When>(
    initial.at ? { mode: "time", at: initial.at } : { mode: canSchedule ? "slot" : "now", at: "" },
  );
  const [whenOpen, setWhenOpen] = useState(false);
  const [whenProblem, setWhenProblem] = useState<string | null>(null);
  const [tab, setTab] = useState<"write" | "previews">("write");
  const [panel, setPanel] = useState<"emoji" | "ai" | null>(null);
  const [sharing, setSharing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);

  // ---- Files ----
  const [uploaded, setUploaded] = useState<ComposeMedia[]>([]);
  const [descriptions, setDescriptions] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState<string[]>([]);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const media = useMemo(
    () =>
      [...uploaded, ...library].map((m) =>
        descriptions[m.id] === undefined ? m : { ...m, description: descriptions[m.id]! },
      ),
    [uploaded, library, descriptions],
  );
  // In the order they were chosen, which is the order they are sent in.
  const files = useMemo(
    () => draft.mediaIds.flatMap((id) => media.find((m) => m.id === id) ?? []),
    [draft.mediaIds, media],
  );

  // ---- What the networks say ----
  const chosen = accounts.filter((a) => draft.accountIds.includes(a.id));
  const networks = [...new Set(chosen.map((a) => a.network))];
  const networkKey = networks.join(",");
  const link = linkOf(draft);
  const badLink = linkIsBad(draft);
  const empty = isEmpty(draft);
  const check = useMemo(
    () =>
      checkComposition({
        networks: networkKey ? (networkKey.split(",") as NetworkId[]) : [],
        mainText: draft.mainText,
        link: link || null,
        variants: draft.variants,
        media: files.map((m) => ({ id: m.id, ...factsFromMedia(m) })),
        firstComment: draft.firstComment,
        commentNetworks,
      }),
    [networkKey, draft.mainText, draft.variants, draft.firstComment, link, files, commentNetworks],
  );
  const toFix = empty ? 0 : check.problems.length + (badLink ? 1 : 0);
  const tooLong = networks.filter(
    (n) => check.byNetwork[n]?.over && check.byNetwork[n].text === draft.mainText,
  );
  const firstStop = Math.min(...tooLong.map((n) => check.byNetwork[n]!.overflowFrom ?? Infinity));
  const noComment = draft.firstComment?.trim()
    ? networks.filter((n) => !commentNetworks.includes(n)).map((n) => NETWORK_NAMES[n])
    : [];

  // A spoken summary that follows the problems, after a short pause so typing is not read letter by letter.
  const summary = empty
    ? ""
    : toFix > 0
      ? [...(badLink ? [t.linkBad] : []), ...check.problems.map((p) => p.message)].join(" ")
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

  // ---- Saving ----
  const save = useAutosave({
    csrfToken,
    id: initial.id,
    revision: initial.revision ?? null,
    body: bodyOf(draft, shortLinksWork),
    worthKeeping: isWorthKeeping(draft),
  });
  // Back from Accounts: what was written before is put in the form again. After the first render, so that the server and
  // the browser draw the same page first.
  const { adopt } = save;
  const adoptLater = useRef(adopt);
  adoptLater.current = adopt;
  useEffect(() => {
    const kept = takeText(memberId, initial.id);
    if (!kept) return;
    adoptLater.current({ id: kept.id, revision: kept.revision });
    setDraft((d) => ({
      ...kept.draft,
      accountIds: d.accountIds.length > 0 ? d.accountIds : kept.draft.accountIds,
    }));
    setWhen(kept.when);
    if (kept.id && kept.id !== initial.id) window.history.replaceState(null, "", `/compose?post=${kept.id}`);
  }, [memberId, initial.id]);

  /** Stores the draft, puts it aside for this tab and goes to Accounts. A slow Studio does not hold the person back. */
  async function leaveForAccounts(e: React.MouseEvent<HTMLAnchorElement>) {
    // In another tab this form stays open, so nothing has to be kept.
    if (e.metaKey || e.ctrlKey || e.shiftKey || !isWorthKeeping(draft)) return;
    e.preventDefault();
    const keep = (id: string | null) => keepText(memberId, { id, revision: save.revision(), draft, when });
    keep(save.id);
    const slow = new Promise<null>((done) => setTimeout(done, 3000, null));
    keep((await Promise.race([save.flush(), slow])) ?? save.id);
    save.stop();
    window.location.assign("/accounts");
  }

  // ---- Changes with a way back ----
  const undoable: Undoable = (message, { network, keys = [] }, change) => {
    const before = draft;
    setDraft(change);
    toast.show({
      title: message,
      group: "compose",
      action: {
        label: t.editor.undo,
        altText: t.editor.undo,
        onSelect: () =>
          setDraft((now) => {
            const back: Draft = { ...now };
            for (const key of keys) Object.assign(back, { [key]: before[key] });
            if (network) {
              back.variants = { ...now.variants, [network]: before.variants[network] };
              if (!before.variants[network]) delete back.variants[network];
              back.startedFrom = { ...now.startedFrom, [network]: before.startedFrom[network] };
            }
            return back;
          }),
      },
    });
  };

  // ---- The writing tools work in the field the cursor was in last ----
  const [fields, setFields] = useState<Record<string, TextTools | null>>({});
  const [entered, setEntered] = useState(MAIN);
  const report: ReportTools = useCallback((id, tools, isEntered) => {
    setFields((all) => ({ ...all, [id]: tools }));
    if (isEntered) setEntered(id);
  }, []);
  const tools = fields[entered] ?? fields[MAIN];

  // ---- Files: dropped, pasted or chosen ----
  async function addFiles(list: File[]) {
    if (!canUpload) return setUploadErrors([t.mediaNotAllowed]);
    const failed: string[] = [];
    const good = list.filter((f) => {
      if (TAKEN_KINDS.includes(f.type)) return true;
      failed.push(t.mediaWrongKind(f.name));
      return false;
    });
    setUploadErrors(failed);
    setUploading((names) => [...names, ...good.map((f) => f.name)]);
    for (const f of good) {
      const added = await uploadImage(csrfToken, f, f.name);
      if ("media" in added) {
        setUploaded((all) => [added.media, ...all]);
        setDraft((d) => ({ ...d, mediaIds: [...d.mediaIds, added.media.id] }));
      } else setUploadErrors((all) => [...all, `${f.name}: ${added.message}`]);
      setUploading((names) => {
        const at = names.indexOf(f.name);
        return names.filter((_, i) => i !== at);
      });
    }
  }
  async function describe(file: ComposeMedia, description: string): Promise<string | null> {
    try {
      const res = await fetch(`/api/media/${file.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ description }),
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) return data.message ?? t.failed;
      setDescriptions((all) => ({ ...all, [file.id]: description.trim() }));
      return null;
    } catch {
      return t.noNetwork;
    }
  }
  const carriesFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");

  // ---- Going to a place on the page ----
  const accountsBox = useRef<HTMLFieldSetElement>(null);
  const goWrite = (id: string) => {
    setTab("write");
    focusOn(id);
  };
  const goPreview = (n: NetworkId, target?: string) => {
    setTab("previews");
    requestAnimationFrame(() => {
      const box = document.getElementById(`compose-preview-${n}`);
      box?.scrollIntoView({ block: "start" });
      const field = document.getElementById(previewTextId(n));
      (box?.querySelector<HTMLElement>(target ?? "textarea") ?? field)?.focus({ preventScroll: true });
    });
  };
  function goFix() {
    if (badLink) return goWrite(LINK);
    const n = networks.find((x) => check.byNetwork[x]?.issues.length);
    if (n) goPreview(n, "[data-fix] button");
  }

  // ---- Sending ----
  const times = usePostingTimes(draft.accountIds, null, save.id);
  const next = times === null || times === "failed" ? undefined : times.next ? new Date(times.next) : null;
  const askWhen = (problem: string) => {
    setWhenProblem(problem);
    setWhenOpen(true);
  };
  async function send() {
    if (busy) return;
    setNotice(null);
    if (chosen.length === 0) {
      setAsked(true);
      setTab("write");
      requestAnimationFrame(() => {
        const box = accountsBox.current;
        (box?.querySelector<HTMLElement>("input:enabled") ?? box)?.focus({ preventScroll: true });
        box?.scrollIntoView({ block: "nearest" });
      });
      return;
    }
    if (uploading.length > 0) return setNotice(t.mediaBusy);
    if (empty) {
      setNotice(t.nothingYet);
      return goWrite(MAIN);
    }
    if (toFix > 0) {
      setNotice(t.blocked(toFix));
      return goFix();
    }
    if (when.mode === "slot" && next === null) return askWhen(t.when.slotNone);
    if (when.mode === "time") {
      const at = fromLocalInput(when.at, timeZone);
      if (!at) return askWhen(t.when.choose);
      if (at.getTime() <= Date.now()) return askWhen(t.when.passed);
    }
    setBusy(true);
    const id = await save.flush();
    if (!id) return setBusy(false);
    try {
      const res = await fetch(`/api/social/posts/${id}/queue`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(
          when.mode === "slot" ? { slot: "next" } : { at: when.mode === "time" ? when.at : null },
        ),
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      if (res.ok) {
        save.stop();
        const shown = !canSchedule ? "approval" : when.mode === "now" ? "now" : "schedule";
        window.location.assign(`/compose?post=${id}&queued=${shown}`);
        return;
      }
      setNotice(data.message ?? t.failed);
    } catch {
      setNotice(t.noNetwork);
    }
    setBusy(false);
  }
  const sendLabel = !canSchedule ? t.sendForApproval : when.mode === "now" ? t.publishNow : t.schedule;

  async function duplicate() {
    const id = await save.flush();
    if (!id) return;
    const refused = await duplicatePost(csrfToken, id);
    if (refused) setNotice(refused);
  }

  // A sheet taller than the window scrolls until its end shows, and stays there.
  const bar = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(128);
  useEffect(() => {
    const measure = () => {
      if (!sheet.current || !bar.current) return;
      const head = parseFloat(getComputedStyle(bar.current).top) + bar.current.offsetHeight;
      setTop(Math.min(head + 4, window.innerHeight - sheet.current.offsetHeight - 88));
    };
    measure();
    window.addEventListener("resize", measure);
    const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (sheet.current) size?.observe(sheet.current);
    if (bar.current) size?.observe(bar.current);
    return () => {
      window.removeEventListener("resize", measure);
      size?.disconnect();
    };
  }, []);

  const tool = "px-2! shadow-none!";
  const setText = (mainText: string) => setDraft((d) => ({ ...d, mainText }));

  return (
    <div
      data-wide
      className="phone:pb-16"
      onDragEnter={(e) => carriesFiles(e) && setDragging(true)}
      onDragOver={(e) => carriesFiles(e) && e.preventDefault()}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        const list = [...e.dataTransfer.files];
        if (list.length === 0) return;
        e.preventDefault();
        setTab("write");
        void addFiles(list);
      }}
    >
      <p className="sr-only" role="status" aria-live="polite" data-testid="composer-announcer">
        {announce}
      </p>

      {/* One bar: what this is, when it goes out, and the one action. */}
      <div
        ref={bar}
        className="sticky top-14 z-20 -mx-6 -mt-6 grid gap-2 bg-bg px-6 py-3 phone:-mx-3 phone:-mt-4 phone:px-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-auto flex min-w-0 flex-wrap items-baseline gap-x-3">
            <h1 className="text-lg font-strong tracking-tight">{t.title}</h1>
            <SaveNote state={save.state} onAgain={() => void save.flush()} />
          </div>
          {toFix > 0 ? (
            <Button className="bg-crit-bg! text-crit! shadow-none! hover:underline" onClick={goFix}>
              <AlertIcon size={16} />
              {t.previewToFix(toFix)}
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                aria-label={t.more}
                className="bg-transparent! shadow-none! hover:bg-hover!"
              >
                <MoreIcon size={18} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem disabled={!isWorthKeeping(draft)} onSelect={() => setSharing(true)}>
                {t.share.action}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!isWorthKeeping(draft)} onSelect={() => void duplicate()}>
                {t.duplicate}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* On a phone these two stay under the thumb, above the assistant's field, which makes room while somebody types.
              They come back a moment after the field is left, or the button that is being pressed would slip away. */}
          <div className="flex gap-2 phone:fixed phone:inset-x-0 phone:bottom-(--foot,0px) phone:justify-end phone:border-t phone:border-border phone:bg-bg phone:px-3 phone:py-2 phone:transition-[bottom] phone:delay-300 phone:duration-0 phone:[:root:has(#main_:is(input,textarea):focus)_&]:bottom-0 phone:[:root:has(#main_:is(input,textarea):focus)_&]:delay-0">
            <WhenChoice
              value={when}
              onChange={(value) => {
                setWhen(value);
                setWhenProblem(null);
              }}
              open={whenOpen}
              onOpenChange={(open) => {
                setWhenOpen(open);
                if (!open) setWhenProblem(null);
              }}
              accountIds={draft.accountIds}
              postId={save.id}
              next={next}
              timeZone={timeZone}
              canSchedule={canSchedule}
              problem={whenProblem}
            />
            <Button
              variant="primary"
              className="phone:flex-1"
              aria-disabled={busy}
              onClick={() => void send()}
            >
              {busy ? t.sending : sendLabel}
            </Button>
          </div>
        </div>
        {notice ? (
          <p
            role="alert"
            data-testid="composer-notice"
            className="rounded-md bg-crit-bg px-3 py-2 text-sm font-medium text-crit"
          >
            {notice}
          </p>
        ) : null}
        <Choice
          state={save.state}
          postId={save.id}
          onMine={() => void save.keepMine()}
          onNew={() => void save.keepAsNew()}
          onTheirs={() => {
            save.stop();
            window.location.assign(`/compose?post=${save.id}`);
          }}
        />
      </div>

      {(initial.notes ?? []).map((note) => (
        <p
          key={note.id}
          data-testid={`composer-${note.id}-note`}
          className={cn(
            "mb-3 max-w-[80ch] text-sm",
            note.id === "review" ? "rounded-md bg-warn-bg px-3 py-2 font-medium text-warn" : "text-text-2",
          )}
        >
          {note.text}
        </p>
      ))}
      {initial.answers?.length ? (
        <div className="mb-4 max-w-[70ch] rounded-lg bg-surface p-4 shadow-card">
          <ClientAnswers answers={initial.answers} timeZone={timeZone} />
        </div>
      ) : null}

      <div className="@container">
        <div
          role="group"
          aria-label={t.tabs.label}
          className="mb-3 flex gap-1 rounded-md bg-surface-2 p-1 @3xl:hidden"
        >
          {(["write", "previews"] as const).map((part) => (
            <button
              key={part}
              type="button"
              aria-pressed={tab === part}
              onClick={() => setTab(part)}
              className="min-h-8 flex-1 rounded-sm text-sm font-medium text-text-2 hover:text-text aria-pressed:bg-surface aria-pressed:text-text aria-pressed:shadow-control touch:min-h-tap"
            >
              {part === "write" ? t.tabs.write : t.previewsToFix(toFix)}
            </button>
          ))}
        </div>

        <div className="grid items-start gap-7 @3xl:grid-cols-[minmax(0,1.15fr)_minmax(21rem,1fr)]">
          <div
            ref={sheet}
            style={{ top }}
            className={cn("min-w-0 @3xl:sticky", tab !== "write" && "hidden @3xl:block")}
          >
            <div className="relative rounded-lg bg-surface shadow-card">
              <PostTo
                box={accountsBox}
                accounts={accounts}
                chosen={draft.accountIds}
                asked={asked}
                canAccounts={canAccounts}
                onChange={(accountIds) => {
                  setNotice(null);
                  setDraft((d) => ({ ...d, accountIds }));
                }}
                onConnect={(e) => void leaveForAccounts(e)}
              />
              <label htmlFor={MAIN} className="sr-only">
                {t.mainLabel}
              </label>
              <PostText
                id={MAIN}
                value={draft.mainText}
                onChange={setText}
                placeholder={t.mainPlaceholder}
                padding="px-5 pb-2 pt-4 phone:px-4"
                className="min-h-52 text-[16px] leading-[26px]"
                overflowFrom={Number.isFinite(firstStop) ? firstStop : null}
                report={report}
                onFiles={(list) => void addFiles(list)}
                describedBy={tooLong.length > 0 ? `${MAIN}-long` : undefined}
              />
              {tooLong.length > 0 ? (
                <p id={`${MAIN}-long`} className="px-5 pb-2 text-xs text-crit phone:px-4">
                  {t.tooLongFor(tooLong.map((n) => NETWORK_NAMES[n]))}
                </p>
              ) : null}
              <PostFiles
                library={media}
                chosen={files}
                canUpload={canUpload}
                uploading={uploading}
                errors={uploadErrors}
                picker={picker}
                libraryOpen={libraryOpen}
                onLibrary={setLibraryOpen}
                onAdd={(list) => void addFiles(list)}
                onChoose={(mediaIds) => setDraft((d) => withFiles(d, mediaIds))}
                onRemove={(file) =>
                  undoable(t.mediaRemoved(file.fileName), { keys: ["mediaIds", "variants"] }, (d) =>
                    withoutFile(d, file.id),
                  )
                }
                onDescribe={describe}
              />

              {draft.link !== null ? (
                <Extra
                  id={LINK}
                  label={t.linkLabel}
                  removeLabel={t.linkRemove}
                  onRemove={() => {
                    undoable(t.linkRemoved, { keys: ["link"] }, (d) => ({ ...d, link: null }));
                    focusOn(MAIN);
                  }}
                >
                  <Input
                    id={LINK}
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    placeholder="https://"
                    value={draft.link}
                    aria-invalid={badLink || undefined}
                    aria-describedby={badLink ? `${LINK}-bad` : undefined}
                    onChange={(e) => setDraft((d) => ({ ...d, link: e.target.value }))}
                  />
                  {badLink ? (
                    <p id={`${LINK}-bad`} className="text-xs font-medium text-crit">
                      {t.linkBad}
                    </p>
                  ) : null}
                  <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm has-[:disabled]:cursor-not-allowed has-[:disabled]:text-text-2 touch:min-h-tap">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0"
                      checked={draft.shortLinks && shortLinksWork}
                      disabled={!shortLinksWork}
                      aria-describedby={`${LINK}-short`}
                      onChange={(e) => setDraft((d) => ({ ...d, shortLinks: e.target.checked }))}
                    />
                    {t.shortLinks}
                  </label>
                  <p id={`${LINK}-short`} className="max-w-[70ch] text-xs text-text-2">
                    {shortLinksWork ? t.shortLinksHelp : t.shortLinksOff}
                  </p>
                </Extra>
              ) : null}

              {draft.firstComment !== null ? (
                <Extra
                  id={COMMENT}
                  label={t.commentLabel}
                  removeLabel={t.commentRemove}
                  onRemove={() => {
                    undoable(t.commentRemoved, { keys: ["firstComment"] }, (d) => ({
                      ...d,
                      firstComment: null,
                    }));
                    focusOn(MAIN);
                  }}
                >
                  <PostText
                    id={COMMENT}
                    value={draft.firstComment}
                    onChange={(firstComment) => setDraft((d) => ({ ...d, firstComment }))}
                    padding="px-3 py-2"
                    className="min-h-16 border border-input-border text-md touch:text-base"
                    report={report}
                    describedBy={`${COMMENT}-help`}
                  />
                  <p id={`${COMMENT}-help`} className="text-xs text-text-2">
                    {t.commentHelp}
                    {networks.map((n) => {
                      const c = check.byNetwork[n]?.comment;
                      return c ? (
                        <span
                          key={n}
                          data-testid={`comment-counter-${n}`}
                          className={cn("ml-2 tabular-nums", c.over && "font-medium text-crit")}
                        >
                          {NETWORK_NAMES[n]} {t.counter(c.count, c.max)}
                        </span>
                      ) : null;
                    })}
                  </p>
                  {noComment.length > 0 ? (
                    <p
                      role="status"
                      className="rounded-md bg-warn-bg px-3 py-2 text-sm text-warn"
                      data-testid="comment-left-out"
                    >
                      {t.commentLeftOut(noComment)}
                    </p>
                  ) : null}
                </Extra>
              ) : null}

              {panel === "ai" && ai ? (
                <div className="border-t border-border px-5 py-3 phone:px-4">
                  <FieldAi
                    id={MAIN}
                    testId="ai-main"
                    value={draft.mainText}
                    setValue={setText}
                    fieldLabel={t.mainLabel}
                    csrfToken={csrfToken}
                    ai={ai}
                  />
                </div>
              ) : null}
              {panel === "emoji" ? (
                <div
                  className="border-t border-border px-4 py-2 phone:px-3"
                  onKeyDown={(e) => e.key === "Escape" && setPanel(null)}
                >
                  <EditorToolbar
                    label={t.editor.emojiList}
                    onAction={(face) => tools?.insert(face)}
                    items={t.editor.emojis.map(([face, label]) => ({
                      id: face,
                      label,
                      face: <span className="text-base">{face}</span>,
                    }))}
                  />
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-x-0.5 border-t border-border px-3 py-1.5 phone:px-2">
                {draft.link === null ? (
                  <Button
                    className={tool}
                    onClick={() => {
                      setDraft((d) => ({ ...d, link: "" }));
                      focusOn(LINK);
                    }}
                  >
                    <LinkIcon size={16} />
                    {t.linkLabel}
                  </Button>
                ) : null}
                {draft.firstComment === null ? (
                  <Button
                    className={tool}
                    onClick={() => {
                      setDraft((d) => ({ ...d, firstComment: "" }));
                      focusOn(COMMENT);
                    }}
                  >
                    <PlusIcon size={16} />
                    {t.commentLabel}
                  </Button>
                ) : null}
                {ai ? (
                  <Button
                    className={cn(tool, "aria-expanded:bg-nav-on")}
                    aria-expanded={panel === "ai"}
                    onClick={() => setPanel((p) => (p === "ai" ? null : "ai"))}
                  >
                    <ComposeIcon size={16} />
                    {t.writingHelp}
                  </Button>
                ) : null}
                <EditorToolbar
                  className="ml-auto"
                  label={t.mainToolbar}
                  onAction={(action) => {
                    if (action === "emoji") setPanel((p) => (p === "emoji" ? null : "emoji"));
                    else tools?.act(action as "ul" | "ol" | "undo" | "redo");
                  }}
                  items={[
                    { id: "ul", label: t.editor.bullets, face: <BulletListIcon size={18} /> },
                    { id: "ol", label: t.editor.numbers, face: <NumberListIcon size={18} /> },
                    {
                      id: "emoji",
                      label: t.editor.emoji,
                      face: <EmojiIcon size={18} />,
                      expanded: panel === "emoji",
                    },
                    {
                      id: "undo",
                      label: t.editor.undo,
                      face: <UndoIcon size={18} />,
                      disabled: !tools?.canUndo,
                    },
                    {
                      id: "redo",
                      label: t.editor.redo,
                      face: <RedoIcon size={18} />,
                      disabled: !tools?.canRedo,
                    },
                  ]}
                />
              </div>
              {dragging ? (
                <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-lg border-2 border-dashed border-primary bg-nav-on text-md font-strong text-text">
                  {canUpload ? t.mediaCatch : t.mediaNotAllowed}
                </div>
              ) : null}
            </div>
          </div>

          <section
            aria-labelledby="compose-previews"
            className={cn("min-w-0", tab !== "previews" && "hidden @3xl:block")}
          >
            <PreviewIndex
              networks={networks}
              found={
                empty
                  ? null
                  : Object.fromEntries(networks.map((n) => [n, check.byNetwork[n]?.issues.length ?? 0]))
              }
              onGo={(n) => goPreview(n)}
            />
            {networks.length === 0 ? (
              <div className="grid max-w-[46ch] gap-1 text-sm">
                <p>{t.previewsEmpty}</p>
                <p className="text-text-2">{t.previewsEmptyMore}</p>
              </div>
            ) : (
              <div className="grid gap-8">
                {networks.map((n) => (
                  <Preview
                    key={n}
                    network={n}
                    draft={draft}
                    check={check.byNetwork[n]!}
                    issues={empty ? [] : check.byNetwork[n]!.issues}
                    accounts={chosen.filter((a) => a.network === n)}
                    files={files}
                    link={link}
                    canThread={THREAD_NETWORKS.includes(n) && commentNetworks.includes(n)}
                    setDraft={setDraft}
                    undoable={undoable}
                    report={report}
                    onPaste={(list) => void addFiles(list)}
                    onAddFile={() => {
                      setTab("write");
                      setLibraryOpen(true);
                    }}
                    onGoTo={(field) => goWrite(field === "comment" ? COMMENT : MAIN)}
                    help={
                      ai
                        ? (id, value, setValue, max) => (
                            <FieldAi
                              id={id}
                              testId={`ai-version-${n}`}
                              value={value}
                              setValue={setValue}
                              fieldLabel={t.versionLabel(NETWORK_NAMES[n])}
                              csrfToken={csrfToken}
                              ai={ai}
                              maxChars={max}
                            />
                          )
                        : undefined
                    }
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      <ShareDialog
        open={sharing}
        onOpenChange={setSharing}
        csrfToken={csrfToken}
        post={save.flush}
        openUntil={initial.openUntil ?? null}
        timeZone={timeZone}
        publicAddress={shortLinksWork}
      />
    </div>
  );
}

/** A field of the sheet that is there only when it is asked for. */
function Extra({
  id,
  label,
  removeLabel,
  onRemove,
  children,
}: {
  id: string;
  label: string;
  removeLabel: string;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1.5 border-t border-border px-5 pb-4 pt-2 phone:px-4">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <Button variant="plain" size="icon" className="-mr-2" aria-label={removeLabel} onClick={onRemove}>
          <CloseIcon size={16} />
        </Button>
      </div>
      {children}
    </div>
  );
}

const clock = (at: Date) => at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function SaveNote({ state, onAgain }: { state: SaveState; onAgain: () => void }) {
  return (
    <p role="status" data-testid="save-state" className="text-xs tabular-nums text-text-2">
      {state.kind === "saving" ? t.save.saving : null}
      {state.kind === "saved" && state.at ? t.save.saved(clock(state.at)) : null}
      {state.kind === "failed" ? (
        <>
          <span className="font-medium text-crit">
            {t.save.failed} {state.message}
          </span>{" "}
          <button type="button" className="font-medium text-link underline touch:min-h-tap" onClick={onAgain}>
            {t.save.again}
          </button>
        </>
      ) : null}
    </p>
  );
}

/** Two states of one draft, or a draft that is none any more: a person decides, and nothing is lost before that. */
function Choice({
  state,
  postId,
  onMine,
  onTheirs,
  onNew,
}: {
  state: SaveState;
  postId: string | null;
  onMine: () => void;
  onTheirs: () => void;
  onNew: () => void;
}) {
  if (state.kind !== "conflict" && state.kind !== "gone") return null;
  const conflict = state.kind === "conflict";
  return (
    <div
      role="alert"
      data-testid="save-choice"
      className="grid gap-2 rounded-md bg-warn-bg px-3 py-2.5 text-sm text-warn"
    >
      <p>
        <span className="font-strong">{conflict ? t.save.conflictTitle : t.save.goneTitle}. </span>
        {conflict ? t.save.conflictBody : t.save.goneBody}
      </p>
      <div className="flex flex-wrap gap-2 text-text">
        {conflict || (state.exists && postId) ? (
          <Button onClick={onTheirs}>{conflict ? t.save.conflictTheirs : t.save.goneOpen}</Button>
        ) : null}
        <Button onClick={conflict ? onMine : onNew}>
          {conflict ? t.save.conflictMine : t.save.goneCopy}
        </Button>
      </div>
    </div>
  );
}
