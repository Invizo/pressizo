"use client";

import { addressFromTitle } from "@studio/core/blog/address";
import { checkFields, mergeProblems, type PostRules, type Problem } from "@studio/core/blog/checks";
import type { PostFields } from "@studio/core/blog/draft";
import { renderMarkdown } from "@studio/core/blog/markdown";
import { SEARCH_DESCRIPTION_MAX } from "@studio/core/blog/seo";
import { goesLive, reachesSite } from "@studio/core/blog/site";
import type { SiteView } from "@studio/core/site/profile";
import { readingMinutes, wordCount } from "@studio/core/blog/stats";
import { formatInZone } from "@studio/core/blog/time";
import type { MediaView } from "@studio/core/media/http";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  Field,
  Input,
  Textarea,
  buttonClasses,
  selectClass,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useEditorWords } from "./editor-words";
import { imageAddress, previewMap } from "../../lib/post-images";
import { withFreeAddresses, withMain, withSite, withTitle } from "../../lib/post-websites";
import { ConflictPanel, type ConflictData } from "./conflict-panel";
import { ImageDialog } from "./image-dialog";
import { MakeCover } from "./make-cover";
import type { AiUse } from "@studio/core/ai/catalogue";
import type { CoverProvider } from "@studio/core/ai/settings";
import { AiAssist } from "../ai/ai-assist";
import { richField } from "../ai/rich-field";
import { useAiChoice } from "../ai/use-ai-choice";
import { useTextareaField } from "../ai/use-textarea-field";
import { BodyEditor, type BodyEditorHandle } from "./rich-editor";
import { DeletePanel } from "./delete-panel";
import { HistoryPanel } from "./history-panel";
import { ProblemsPanel } from "./problems-panel";
import { ReviewPanel } from "./review-panel";
import { VisibilityPanel } from "./visibility-panel";
import { SeoPanel } from "./seo-panel";
import { WebsitesPanel, websiteFieldId, type Websites } from "./websites-panel";

export const AUTOSAVE_MS = 3000;
const RETRY_MS = 10_000;

/** The control a problem is about. The address and the date are of one website; the rest is of the post. */
function controlOf({ field, app }: Problem): string {
  if (field === "slug" || field === "date") return websiteFieldId(field, app);
  if (field === "coverAlt") return "post-cover-alt";
  return field === "canonicalUrl" ? "post-canonical" : `post-${field}`;
}

type Props = {
  postId: string;
  app: { slug: string; name: string };
  /** The apps the post can move to, its own included; empty when its app can no longer change. */
  appChoices: { slug: string; name: string }[];
  /** The post's file is on GitHub, so its address no longer follows the title. */
  onGithub: boolean;
  csrfToken: string;
  canWrite: boolean;
  /** The member could write, but the post waits for review: they may take it back first. */
  canTakeBack: boolean;
  /** How the site shows posts and images; null while it is not set up. */
  site: SiteView | null;
  /** What the site asks of this post. */
  rules: PostRules;
  /** The branch posts are saved to, or null without a connected repository. */
  branch: string | null;
  /** The post is visible or scheduled and the member may not change live posts. */
  liveLocked: boolean;
  postStatus: "hidden" | "in_review" | "scheduled" | "visible" | "failed";
  reviewNote: string | null;
  /** The post's updatedAt. A reviewer's decision names it, so nothing goes out that this page does not show. */
  read: string;
  canPublish: boolean;
  canDelete: boolean;
  scheduledLabel: string | null;
  lastError: string | null;
  timeZone: string;
  initial: { fields: PostFields; body: string; autosavedAt: string | null; hasDraft: boolean };
  images: MediaView[];
  /** The websites this post is on or can be put on. */
  websites?: Websites | null;
  /** Present when the member may use AI writing help; its `provider` is null without a key. */
  ai?: AiUse | null;
  /** Present when the member may make covers with AI; `from` is null while none of their keys can make a picture. */
  coverAi?: { from: CoverProvider | null } | null;
};

type Status =
  | { kind: "idle" }
  | { kind: "dirty" }
  | { kind: "saving" }
  | { kind: "saved"; at: string; restored?: boolean }
  /** What is typed is what GitHub has. `at` is set after a save on this page. */
  | { kind: "github"; at?: string; unchanged?: boolean }
  | { kind: "error"; message: string };

const outside = (s: { fields: PostFields; app: string }) =>
  JSON.stringify([s.fields.title, s.fields.slug, s.app]);

/** The post editor: the text first, its settings beside or below it, a preview, word count, reading time and an autosave to the Studio (never a commit). */
export function PostEditor({
  postId,
  app,
  appChoices,
  onGithub,
  csrfToken,
  canWrite,
  canTakeBack,
  site,
  rules,
  branch,
  liveLocked,
  postStatus,
  reviewNote,
  read,
  canPublish,
  canDelete,
  scheduledLabel,
  lastError,
  timeZone,
  initial,
  images: initialImages,
  websites = null,
  ai: aiAtStart = null,
  coverAi = null,
}: Props) {
  const t = useEditorWords();
  const router = useRouter();
  const ai = useAiChoice(csrfToken, aiAtStart);
  const [fields, setFields] = useState<PostFields>(initial.fields);
  const [body, setBody] = useState(initial.body);
  /** Kept in the Studio, a post has its address and date with each website, so they are not shown apart from them. */
  const perWebsite = websites !== null && site?.inStudio === true;
  const [showWebsites] = useState(websites !== null && (perWebsite || initial.fields.sites.length > 0));
  const [appSlug, setAppSlug] = useState(app.slug);
  const [appImages, setImages] = useState(initialImages);
  // After the post moved to another app, the page comes back with that app's files.
  useEffect(() => setImages(initialImages), [app.slug]);
  const images = useMemo(() => (appSlug === app.slug ? appImages : []), [appSlug, app.slug, appImages]);
  const [view, setView] = useState<"write" | "preview">("write");
  const [coverOpen, setCoverOpen] = useState(false);
  const [moveTo, setMoveTo] = useState<{ slug: string; name: string } | null>(null);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [serverProblems, setServerProblems] = useState<Problem[]>([]);
  const [conflict, setConflict] = useState<ConflictData | null>(null);
  const [saving, setSaving] = useState(false);
  /** The member pressed something that saves to GitHub. Until then nothing says what is missing. */
  const [tried, setTried] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>(
    initial.autosavedAt
      ? {
          kind: "saved",
          at: formatInZone(new Date(initial.autosavedAt), timeZone, "d MMM, HH:mm"),
          restored: initial.hasDraft,
        }
      : { kind: onGithub ? "github" : "idle" },
  );

  const latest = useRef({ fields, body, app: appSlug });
  latest.current = { fields, body, app: appSlug };
  /** What the page around the editor shows of the post: its heading, the title to type before deleting, its files. */
  const shownOutside = useRef(outside(latest.current));
  const dirty = useRef(false);
  const bodyHandle = useRef<BodyEditorHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const bodyField = useMemo(() => richField(() => bodyHandle.current), []);
  const descriptionField = useTextareaField("post-description", fields.description, (next) =>
    setField("description", next),
  );
  const timer = useRef<number | undefined>(undefined);
  const sending = useRef<Promise<boolean>>(Promise.resolve(true));

  /** One autosave at a time: a late older one would put back the text and the app of before. Leaving does not wait. */
  function flush(leaving = false): Promise<boolean> {
    const sent = leaving ? store(true) : sending.current.then(() => store());
    sending.current = sent;
    return sent;
  }

  async function store(keepalive = false): Promise<boolean> {
    window.clearTimeout(timer.current);
    if (!dirty.current) return true;
    dirty.current = false;
    setStatus({ kind: "saving" });
    const sent = latest.current;
    try {
      const res = await fetch(`/api/posts/${postId}/draft`, {
        method: "PUT",
        keepalive,
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ ...sent, app: appChoices.length > 0 ? sent.app : undefined }),
      });
      const data = (await res.json()) as {
        autosavedAt?: string;
        error?: string;
        message?: string;
        problems?: Problem[];
      };
      if (res.ok && data.autosavedAt) {
        const now = latest.current.fields;
        const free = onGithub ? now : withFreeAddresses(now, sent.fields, data.problems ?? []);
        if (free !== now) {
          // The address came from the title, not from the member, so a taken one is replaced without asking.
          latest.current = { ...latest.current, fields: free };
          setFields((f) => withFreeAddresses(f, sent.fields, data.problems ?? []));
          dirty.current = true;
          return await store(keepalive);
        }
        setServerProblems(data.problems ?? []);
        if (!onGithub && shownOutside.current !== outside(sent)) {
          shownOutside.current = outside(sent);
          router.refresh();
        }
        setStatus(
          dirty.current
            ? { kind: "dirty" }
            : { kind: "saved", at: formatInZone(new Date(data.autosavedAt), timeZone, "d MMM, HH:mm") },
        );
        return true;
      }
      if (data.error === "in_review") {
        // Sent for review meanwhile, here or by someone else. Trying again cannot help; the page shows the lock.
        dirty.current = true;
        setStatus({ kind: "error", message: data.message ?? "" });
        router.refresh();
        return false;
      }
      fail(data.message ?? "The Studio refused the draft.");
    } catch {
      fail("the Studio could not be reached.");
    }
    return false;
  }

  async function saveToGithub(extra: Record<string, unknown> = {}) {
    setSaving(true);
    setSaveError(null);
    setConflict(null);
    if (!(await flush())) {
      setSaving(false);
      setSaveError(t.notSaved("the draft could not be stored first. Try again."));
      return;
    }
    try {
      const res = await fetch(`/api/posts/${postId}/save`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(extra),
      });
      const data = (await res.json()) as {
        commitSha?: string | null;
        unchanged?: boolean;
        message?: string;
        problems?: Problem[];
        conflict?: ConflictData;
        taken?: boolean;
      };
      if (res.ok && data.taken) {
        router.refresh();
        window.location.reload();
        return;
      }
      if (res.ok) {
        committed(data.unchanged);
        router.refresh();
      } else if (res.status === 409 && data.conflict) {
        setConflict(data.conflict);
      } else {
        if (data.problems) setServerProblems(data.problems);
        setSaveError(data.message ?? t.saveRefused);
      }
    } catch {
      setSaveError(t.saveUnreachable);
    }
    setSaving(false);
  }

  /** GitHub has the text now. Something typed since then is not part of it. */
  function committed(unchanged = false) {
    setTried(false);
    if (dirty.current) return;
    setStatus({ kind: "github", at: formatInZone(new Date(), timeZone, "d MMM, HH:mm"), unchanged });
  }

  function fail(message: string) {
    dirty.current = true;
    setStatus({ kind: "error", message });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), RETRY_MS);
  }

  function touch() {
    if (!canWrite) return;
    dirty.current = true;
    setStatus({ kind: "dirty" });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS);
  }

  // Leaving the page with unsaved typing sends it first.
  useEffect(() => {
    const onHide = () => {
      if (dirty.current) void flush(true);
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.clearTimeout(timer.current);
    };
  }, []);

  const setField = <K extends keyof PostFields>(key: K, value: PostFields[K]) => {
    setFields((f) => ({ ...f, [key]: value }));
    touch();
  };

  const takeCover = (image: MediaView, alt: string) => {
    setFields((f) => ({ ...f, cover: imageAddress(site, appSlug, image), coverAlt: alt }));
    touch();
  };

  const setTitle = (title: string) => {
    setFields((f) => (onGithub ? { ...f, title } : withTitle(f, title, addressFromTitle(title))));
    touch();
  };

  const changeWebsites = (change: (fields: PostFields) => PostFields) => {
    setFields(change);
    touch();
  };

  /** Stored at once, not after a pause: the images to choose from come with the answer. */
  function changeApp(next: string) {
    if (onGithub) {
      setMoveError(null);
      setMoveTo(appChoices.find((a) => a.slug === next) ?? null);
      return;
    }
    const moved = withMain(latest.current.fields, appSlug, next);
    setAppSlug(next);
    setFields(moved);
    latest.current = { ...latest.current, fields: moved, app: next };
    dirty.current = true;
    void flush();
  }

  /** What is typed is stored first; the page is then read again, since the addresses of its pictures changed. */
  async function move(target: string) {
    setMoving(true);
    setMoveError(null);
    try {
      await flush();
      const res = await fetch(`/api/posts/${postId}/move`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ app: target }),
      });
      if (res.ok) return window.location.reload();
      setMoveError(((await res.json()) as { message?: string }).message ?? t.moveFailed);
    } catch {
      setMoveError(t.moveFailed);
    }
    setMoving(false);
  }

  const html = useMemo(
    () => renderMarkdown(body, previewMap(site, appSlug, images)),
    [body, site, appSlug, images],
  );
  const problems = useMemo(
    () => mergeProblems(checkFields(fields, body, rules), serverProblems),
    [fields, body, rules, serverProblems],
  );
  const saveBlocked = tried && problems.length > 0;
  const errorFor = (field: Problem["field"], app?: string) =>
    tried ? problems.find((p) => p.field === field && p.app === app)?.message : undefined;

  /** Asked by every button that saves to GitHub: whether it may go on. If not, the page now says what is missing. */
  function checkBeforeSave() {
    setTried(true);
    if (problems.length === 0) return true;
    focusFirstProblem();
    return false;
  }

  /** The title and the text come first on the page; the other controls are asked for in the order they stand there. */
  function focusFirstProblem() {
    const about = (field: Problem["field"]) => problems.some((p) => p.field === field);
    if (about("body") && !about("title")) {
      flushSync(() => setView("write"));
      bodyHandle.current?.focus();
      return;
    }
    const controls = problems.map((p) => `[id="${controlOf(p)}"]`).join(",");
    const target = root.current?.querySelector<HTMLElement>(controls);
    target?.closest("details")?.setAttribute("open", "");
    target?.focus();
  }

  const coverImage = images.find((m) => imageAddress(site, app.slug, m) === fields.cover);
  const words = wordCount(body);
  const descriptionMax = rules.description.max;
  const shownTitle = fields.title.trim() || t.noTitle;

  const statusText =
    status.kind === "saving"
      ? t.saving
      : status.kind === "dirty"
        ? t.unsaved
        : status.kind === "error"
          ? t.notSaved(status.message)
          : status.kind === "saved"
            ? status.restored
              ? t.restoredAt(status.at)
              : t.savedAt(status.at)
            : status.kind === "github"
              ? status.unchanged
                ? t.savedUnchanged
                : status.at
                  ? t.savedToGithub(status.at)
                  : t.onGithub
              : t.neverSaved;
  // Beside the save button: why a save failed, or the same words as below the text once it worked.
  const saveNote = saveError ?? (status.kind === "github" && status.at ? statusText : null);

  const toggle = (which: "write" | "preview", label: string) => (
    <button
      type="button"
      aria-pressed={view === which}
      onClick={() => setView(which)}
      className={buttonClasses(view === which ? "primary" : "default")}
    >
      {label}
    </button>
  );

  return (
    <div ref={root} data-wide className="@container">
      <div className="grid gap-4 @3xl:grid-cols-[minmax(0,1fr)_20rem] @5xl:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="grid min-w-0 content-start gap-4">
          <div className="rounded-lg bg-surface p-4 shadow-card">
            <Field id="post-title" label={t.titleLabel} error={errorFor("title")}>
              <Input
                value={fields.title}
                readOnly={!canWrite}
                maxLength={300}
                autoFocus={canWrite && !onGithub && initial.fields.title === ""}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
          </div>

          {conflict ? (
            <ConflictPanel
              conflict={conflict}
              busy={saving}
              onKeepMine={() => void saveToGithub({ overwrite: { theirsSha: conflict.theirs?.sha ?? null } })}
              onUseTheirs={() => void saveToGithub({ take: "github" })}
              onLater={() => setConflict(null)}
            />
          ) : null}

          <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t.viewLabel}>
            {toggle("write", t.write)}
            {toggle("preview", t.preview)}
          </div>

          <section
            aria-label={t.write}
            className={`min-w-0 content-start gap-2 rounded-lg bg-surface p-4 shadow-card ${view === "write" ? "grid" : "hidden"}`}
          >
            <BodyEditor
              site={site}
              ref={bodyHandle}
              toolbarExtra={
                ai && canWrite ? (
                  <AiAssist
                    csrfToken={csrfToken}
                    ai={ai}
                    fieldLabel={t.bodyLabel}
                    field={bodyField}
                    app={appSlug}
                    testId="ai-body"
                  />
                ) : null
              }
              value={body}
              readOnly={!canWrite}
              app={appSlug}
              csrfToken={csrfToken}
              images={images}
              onImagesChange={setImages}
              onChange={(md) => {
                setBody(md);
                touch();
              }}
            />
            {errorFor("body") ? (
              <p id="post-body-error" role="alert" className="text-xs font-medium text-crit">
                {errorFor("body")}
              </p>
            ) : null}
            <p className="flex flex-wrap gap-x-4 text-xs text-text-2">
              <span data-testid="word-count">{t.words(words)}</span>
              <span data-testid="reading-time">{t.readingTime(readingMinutes(body))}</span>
              <span role="status" aria-live="polite" data-testid="autosave-status">
                {statusText}
              </span>
            </p>
          </section>

          <section
            aria-label={t.previewTitle}
            className={`min-w-0 rounded-lg bg-surface p-4 shadow-card ${view === "preview" ? "" : "hidden"}`}
          >
            <p className="mb-3 text-xs text-text-2">{t.previewNote}</p>
            <article className="post-preview" data-testid="preview">
              <header>
                <p className="post-preview-title">{shownTitle}</p>
                {fields.description.trim() ? <p className="post-preview-lede">{fields.description}</p> : null}
                <p className="post-preview-meta">
                  {fields.date}, {t.readingTime(readingMinutes(body))}
                </p>
              </header>
              {body.trim() ? (
                <div className="post-preview-body" dangerouslySetInnerHTML={{ __html: html }} />
              ) : (
                <p className="text-text-2">{t.previewEmpty}</p>
              )}
            </article>
          </section>
        </div>

        <section aria-label={t.settings} className="grid min-w-0 content-start gap-4">
          <div className="grid gap-4 rounded-lg bg-surface p-4 shadow-card">
            {canWrite ? (
              <div className="grid gap-2">
                <div>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={saving || liveLocked}
                    aria-disabled={saveBlocked || undefined}
                    aria-describedby={saveBlocked && !liveLocked ? "save-blocked" : undefined}
                    onClick={() => checkBeforeSave() && void saveToGithub()}
                  >
                    {saving ? t.saving2 : t.save}
                  </Button>
                </div>
                {liveLocked ? (
                  <p className="text-sm text-text-2">{t.saveBlockedVisible}</p>
                ) : saveBlocked ? (
                  <p id="save-blocked" className="text-sm text-text-2">
                    {t.problemsCount(problems.length)}
                  </p>
                ) : null}
                {saveNote ? (
                  <p
                    role={saveError ? "alert" : "status"}
                    className={`text-sm ${saveError ? "text-crit" : "text-ok"}`}
                    data-testid="save-note"
                  >
                    {saveNote}
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="text-sm text-text-2">{canTakeBack ? t.reviewLocked : t.readOnly}</p>
            )}
            {appChoices.length > 1 ? (
              <Field id="post-app" label={t.appLabel} help={onGithub ? t.appMoveHelp : t.appHelp}>
                <select
                  className={selectClass}
                  value={appSlug}
                  disabled={moving}
                  onChange={(e) => changeApp(e.target.value)}
                >
                  {appChoices.map((a) => (
                    <option key={a.slug} value={a.slug}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              <dl className="grid gap-1" data-testid="post-app-fixed">
                <dt className="text-sm">{t.appLabel}</dt>
                <dd className="font-medium">{app.name}</dd>
              </dl>
            )}
            {moving || moveError ? (
              <p
                role={moveError ? "alert" : "status"}
                className={`text-sm ${moveError ? "text-crit" : "text-text-2"}`}
              >
                {moveError ?? t.moving}
              </p>
            ) : null}
            <Dialog open={moveTo !== null} onOpenChange={(open) => !open && setMoveTo(null)}>
              <DialogContent
                title={t.moveTitle(moveTo?.name ?? "")}
                description={fields.sites.some((s) => s.app === moveTo?.slug) ? t.moveSwapBody : t.moveBody}
                footer={
                  <>
                    <DialogClose asChild>
                      <Button type="button">{t.moveCancel}</Button>
                    </DialogClose>
                    <DialogClose asChild>
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() => moveTo && void move(moveTo.slug)}
                      >
                        {t.moveConfirm}
                      </Button>
                    </DialogClose>
                  </>
                }
              />
            </Dialog>
            {branch ? (
              <p
                className={`text-sm [overflow-wrap:anywhere] ${reachesSite(site, branch) ? "text-text-2" : "text-warn"}`}
                data-testid="save-branch"
              >
                {reachesSite(site, branch) ? t.branch(branch) : goesLive(site, branch)}
              </p>
            ) : null}
            {perWebsite ? null : (
              <Field id="post-date" label={t.dateLabel} error={errorFor("date")}>
                <Input
                  type="date"
                  value={fields.date}
                  readOnly={!canWrite}
                  onChange={(e) => setField("date", e.target.value)}
                />
              </Field>
            )}
          </div>

          {websites && showWebsites ? (
            <WebsitesPanel
              main={appSlug}
              websites={websites}
              fields={fields}
              canWrite={canWrite && !liveLocked}
              inStudio={perWebsite}
              errorFor={errorFor}
              onChange={changeWebsites}
            />
          ) : null}

          <div className="grid gap-2 rounded-lg bg-surface p-4 shadow-card">
            <p className="text-sm font-medium">{t.coverTitle}</p>
            <p className="text-xs text-text-2">{t.coverHelp}</p>
            {fields.cover ? (
              <>
                {coverImage ? (
                  <img
                    src={coverImage.thumbUrl ?? coverImage.fileUrl}
                    alt={fields.coverAlt}
                    width={480}
                    height={270}
                    data-testid="cover-picture"
                    className="aspect-video w-full rounded-md bg-surface-2 object-cover"
                  />
                ) : null}
                <p className="text-xs text-text-2 [overflow-wrap:anywhere]" data-testid="cover-address">
                  {fields.cover}
                </p>
              </>
            ) : (
              <p className="text-sm text-text-2">{t.coverNone}</p>
            )}
            {errorFor("cover") ? (
              <p id="post-cover-error" role="alert" className="text-xs font-medium text-crit">
                {errorFor("cover")}
              </p>
            ) : null}
            {canWrite ? (
              <div className="flex flex-wrap gap-2">
                <Button id="post-cover" type="button" onClick={() => setCoverOpen(true)}>
                  {fields.cover ? t.coverChange : t.coverChoose}
                </Button>
                {coverAi ? (
                  <MakeCover
                    csrfToken={csrfToken}
                    app={appSlug}
                    title={fields.title}
                    description={fields.description}
                    slug={fields.slug}
                    from={coverAi.from}
                    onUse={(image, alt) => {
                      setImages((all) => [image, ...all]);
                      takeCover(image, alt);
                    }}
                  />
                ) : null}
                {fields.cover ? (
                  <Button
                    type="button"
                    onClick={() => {
                      setField("cover", "");
                      setField("coverAlt", "");
                    }}
                  >
                    {t.coverRemove}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {fields.cover ? (
              <Field
                id="post-cover-alt"
                label={t.coverAltLabel}
                help={t.coverAltHelp}
                error={errorFor("coverAlt")}
              >
                <Input
                  value={fields.coverAlt}
                  readOnly={!canWrite}
                  maxLength={300}
                  onChange={(e) => setField("coverAlt", e.target.value)}
                />
              </Field>
            ) : null}
          </div>

          <ReviewPanel
            postId={postId}
            csrfToken={csrfToken}
            status={postStatus}
            reviewNote={reviewNote}
            read={read}
            canWrite={canWrite}
            canTakeBack={canTakeBack}
            canPublish={canPublish}
            beforeSend={() => flush()}
            blocked={saveBlocked}
            check={checkBeforeSave}
            onCommitted={committed}
          />

          <VisibilityPanel
            postId={postId}
            csrfToken={csrfToken}
            status={postStatus}
            scheduledLabel={scheduledLabel}
            lastError={lastError}
            read={read}
            timeZone={timeZone}
            canPublish={canPublish}
            beforeAction={() => flush()}
            blocked={saveBlocked}
            check={checkBeforeSave}
            site={site}
            branch={branch}
            onCommitted={committed}
          />

          {tried || problems.length === 0 ? (
            <div className="rounded-lg bg-surface p-4 shadow-card">
              <ProblemsPanel
                problems={problems}
                disabled={!canWrite}
                onUseSlug={(slug, app) =>
                  changeWebsites((f) => {
                    if (app === undefined) return { ...f, slug };
                    const on = f.sites.find((s) => s.app === app);
                    return on ? withSite(f, { ...on, slug }) : f;
                  })
                }
              />
            </div>
          ) : null}

          <div className="grid gap-4 rounded-lg bg-surface p-4 shadow-card">
            <div className="grid min-w-0 content-start gap-2">
              <Field
                id="post-description"
                label={t.descriptionLabel}
                error={errorFor("description")}
                help={
                  <>
                    {t.descriptionHelp}{" "}
                    <span
                      data-testid="description-counter"
                      className={
                        descriptionMax !== null && fields.description.trim().length > descriptionMax
                          ? "font-medium text-crit"
                          : ""
                      }
                    >
                      {t.counter(fields.description.trim().length, descriptionMax)}
                    </span>
                  </>
                }
              >
                <Textarea
                  value={fields.description}
                  readOnly={!canWrite}
                  rows={3}
                  onChange={(e) => setField("description", e.target.value)}
                />
              </Field>
              {ai && canWrite ? (
                <AiAssist
                  csrfToken={csrfToken}
                  ai={ai}
                  fieldLabel={t.descriptionLabel}
                  field={descriptionField}
                  app={appSlug}
                  maxChars={descriptionMax ?? SEARCH_DESCRIPTION_MAX}
                  testId="ai-description"
                />
              ) : null}
            </div>
            {perWebsite ? null : (
              <Field id="post-slug" label={t.slugLabel} help={t.slugHelp} error={errorFor("slug")}>
                <Input
                  value={fields.slug}
                  readOnly={!canWrite}
                  maxLength={63}
                  onChange={(e) => setField("slug", e.target.value.toLowerCase())}
                />
              </Field>
            )}
          </div>

          <SeoPanel
            site={site}
            app={appSlug}
            fields={fields}
            canWrite={canWrite}
            canonicalError={errorFor("canonicalUrl")}
            onChange={setField}
          />

          <HistoryPanel
            postId={postId}
            csrfToken={csrfToken}
            timeZone={timeZone}
            canWrite={canWrite && !liveLocked}
            beforeRestore={() => flush()}
          />

          {canDelete ? <DeletePanel postId={postId} csrfToken={csrfToken} /> : null}
        </section>
      </div>

      <ImageDialog
        site={site}
        open={coverOpen}
        onOpenChange={setCoverOpen}
        mode="cover"
        app={appSlug}
        csrfToken={csrfToken}
        images={images}
        onImagesChange={setImages}
        onInsert={({ image, alt }) => {
          setCoverOpen(false);
          takeCover(image, alt);
        }}
      />
    </div>
  );
}
