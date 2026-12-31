"use client";

import { addressFromTitle } from "@studio/core/blog/address";
import {
  checkFields,
  checkSites,
  mergeProblems,
  type PostRules,
  type Problem,
} from "@studio/core/blog/checks";
import type { PostFields } from "@studio/core/blog/draft";
import { renderMarkdown } from "@studio/core/blog/markdown";
import { SEARCH_DESCRIPTION_MAX } from "@studio/core/blog/seo";
import { goesLive, reachesSite } from "@studio/core/blog/site";
import type { SiteView } from "@studio/core/site/profile";
import { readingMinutes, wordCount } from "@studio/core/blog/stats";
import { formatInZone } from "@studio/core/blog/time";
import type { MediaView } from "@studio/core/media/http";
import {
  Badge,
  Button,
  ChevronLeftIcon,
  Dialog,
  DialogClose,
  DialogContent,
  Field,
  Input,
  selectClass,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { blogText } from "../../lib/blog-text";
import { useEditorWords } from "./editor-words";
import { onHandIn } from "../../lib/hand-in";
import { imageAddress, previewMap } from "../../lib/post-images";
import {
  categoryOn,
  linkOf,
  withFreeAddresses,
  withMain,
  withSite,
  withTitle,
} from "../../lib/post-websites";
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
import { AuthorField, type AuthorChoice } from "./author-field";
import { DeletePanel } from "./delete-panel";
import { HistoryPanel } from "./history-panel";
import { ModeSwitch } from "./mode-switch";
import { Fold } from "./fold";
import { ProblemsPanel } from "./problems-panel";
import { ReviewPanel } from "./review-panel";
import { VisibilityPanel } from "./visibility-panel";
import { SeoBox, type SeoTab } from "./seo-box";
import { TagsField } from "./tags-field";
import { TitleField } from "./title-field";
import { WebsitesPanel, WebsiteWords, websiteFieldId, type Websites } from "./websites-panel";
import { send } from "../integrations/send";
import type { AddCategory } from "./category-field";

export const AUTOSAVE_MS = 3000;
const RETRY_MS = 10_000;
/** A browser refuses a request with keepalive from 64 KB on. */
const KEEPALIVE_BYTES = 60_000;
const fitsKeepalive = (body: string) => new Blob([body]).size < KEEPALIVE_BYTES;

/** The control a problem is about. The address and the date are of one website; the rest is of the post. */
function controlOf({ field, app }: Problem): string {
  if (field === "slug" || field === "date") return websiteFieldId(field, app);
  if (field === "coverAlt") return "post-cover-alt";
  if (field === "schemaMarkup") return "post-schema";
  return field === "canonicalUrl" ? "post-canonical" : `post-${field}`;
}

type Props = {
  postId: string;
  /** The title as stored: the page's heading, which does not change with every key. */
  savedTitle: string;
  /** The published post on the site; null while it is not there or its address is not known. */
  viewUrl: string | null;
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
  /** The member may add a category to a website, here and on the Categories page. */
  canAddCategories?: boolean;
  author?: AuthorChoice;
  /** Present when the member may use AI writing help; its `provider` is null without a key. */
  ai?: AiUse | null;
  /** Present when the member may make covers with AI; `from` is null while none of their keys can make a picture. */
  coverAi?: { from: CoverProvider | null; team: boolean; mayConnect: boolean } | null;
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

/**
 * The post editor, filling the workspace: a bar with where the post stands and Save, the post as a page to write on,
 * and its settings beside or below it. An autosave keeps the text in the Studio (never a commit).
 */
export function PostEditor({
  postId,
  savedTitle,
  viewUrl,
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
  websites: websitesAtStart = null,
  canAddCategories = false,
  author,
  ai: aiAtStart = null,
  coverAi = null,
}: Props) {
  const t = useEditorWords();
  const router = useRouter();
  const ai = useAiChoice(csrfToken, aiAtStart);
  const [fields, setFields] = useState<PostFields>(initial.fields);
  const [body, setBody] = useState(initial.body);
  /** Categories added on this page, by website. The page itself is not read again for them. */
  const [added, setAdded] = useState<Record<string, string[]>>({});
  const websites = useMemo(
    () =>
      websitesAtStart && {
        ...websitesAtStart,
        list: websitesAtStart.list.map((w) => ({
          ...w,
          categories: [...new Set([...w.categories, ...(added[w.slug] ?? [])])].sort((a, b) =>
            a.localeCompare(b, "en", { sensitivity: "base" }),
          ),
        })),
      },
    [websitesAtStart, added],
  );
  /** The category the post had with another main website, for choosing that one again. */
  const categoryBefore = useRef(new Map<string, string>());
  /** Kept in the Studio, a post has its address and date with each website, so they are not shown apart from them. */
  const perWebsite = websites !== null && site?.inStudio === true;
  const [showWebsites] = useState(websites !== null && (perWebsite || initial.fields.sites.length > 0));
  const [appSlug, setAppSlug] = useState(app.slug);
  const [appImages, setImages] = useState(initialImages);
  // After the post moved to another app, the page comes back with that app's files.
  useEffect(() => setImages(initialImages), [app.slug]);
  const images = useMemo(() => (appSlug === app.slug ? appImages : []), [appSlug, app.slug, appImages]);
  const [view, setView] = useState<"write" | "preview">("write");
  const [seoTab, setSeoTab] = useState<SeoTab>("general");
  const [coverOpen, setCoverOpen] = useState(false);
  const [moveTo, setMoveTo] = useState<{ slug: string; name: string } | null>(null);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [serverProblems, setServerProblems] = useState<Problem[]>([]);
  const [conflict, setConflict] = useState<ConflictData | null>(null);
  const [saving, setSaving] = useState(false);
  const [minorEdit, setMinorEdit] = useState(false);
  /** Only a published post has an updated date that a save moves. */
  const offersMinorEdit = canWrite && postStatus === "visible" && !liveLocked;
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
  const gone = useRef(false);

  /** One autosave at a time: a late older one would put back the text and the app of before. Leaving does not wait. */
  function flush(leaving = false): Promise<boolean> {
    const sent = leaving ? store(true) : sending.current.then(() => store());
    sending.current = sent;
    return sent;
  }

  const request = () => {
    const { app, ...sent } = latest.current;
    return JSON.stringify({ ...sent, app: appChoices.length > 0 ? app : undefined });
  };

  async function store(keepalive = false): Promise<boolean> {
    window.clearTimeout(timer.current);
    if (!dirty.current) return true;
    dirty.current = false;
    setStatus({ kind: "saving" });
    const sent = latest.current;
    const body = request();
    try {
      const res = await fetch(`/api/posts/${postId}/draft`, {
        method: "PUT",
        keepalive: keepalive && fitsKeepalive(body),
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body,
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
        body: JSON.stringify({ ...extra, ...(minorEdit && offersMinorEdit ? { minorEdit } : {}) }),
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
    // It is said about one save. Left on, it would hide the next real update.
    setMinorEdit(false);
    if (dirty.current) return;
    setStatus({ kind: "github", at: formatInZone(new Date(), timeZone, "d MMM, HH:mm"), unchanged });
  }

  function fail(message: string) {
    dirty.current = true;
    setStatus({ kind: "error", message });
    window.clearTimeout(timer.current);
    if (!gone.current) timer.current = window.setTimeout(() => void flush(), RETRY_MS);
  }

  function touch() {
    if (!canWrite) return;
    dirty.current = true;
    setStatus({ kind: "dirty" });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS);
  }

  const handOver = useRef(flush);
  handOver.current = flush;

  // Leaving with unsaved typing sends it first. A long text needs the page a moment longer, so the browser asks.
  useEffect(() => {
    gone.current = false;
    const onHide = () => void handOver.current(true);
    const onClose = (event: BeforeUnloadEvent) => {
      if (!dirty.current || fitsKeepalive(request())) return;
      event.preventDefault();
      void handOver.current(true);
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("beforeunload", onClose);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("beforeunload", onClose);
      gone.current = true;
      window.clearTimeout(timer.current);
      void handOver.current();
    };
  }, []);

  // The assistant reads and changes the stored text, so it gets the newest one.
  useEffect(() => onHandIn(() => handOver.current()), []);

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

  const addCategory: AddCategory = async (website, name) => {
    const result = await send(`/api/apps/${website}/terms`, csrfToken, { kind: "category", name });
    if (!result.ok) return { error: result.message ?? t.categoryFailed };
    const term = result.data!.term as { name: string };
    setAdded((all) => ({ ...all, [website]: [...(all[website] ?? []), term.name] }));
    return { name: term.name };
  };

  /** Stored at once, not after a pause: the images to choose from come with the answer. */
  function changeApp(next: string) {
    if (onGithub) {
      setMoveError(null);
      setMoveTo(appChoices.find((a) => a.slug === next) ?? null);
      return;
    }
    const { fields: now } = latest.current;
    let moved = withMain(now, appSlug, next);
    if (perWebsite && moved === now) {
      categoryBefore.current.set(appSlug, now.category);
      const website = websites?.list.find((w) => w.slug === next);
      moved = { ...now, category: categoryOn(website, now.category, categoryBefore.current.get(next)) };
    }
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
    () => renderMarkdown(body, previewMap(site, appSlug, images), { contents: fields.showContents }),
    [body, site, appSlug, images, fields.showContents],
  );
  const problems = useMemo(
    () =>
      mergeProblems(
        [
          ...checkFields(fields, body, rules),
          ...checkSites(fields.sites, (on) => websites?.list.find((w) => w.slug === on)?.name ?? null),
        ],
        serverProblems,
      ),
    [fields, body, rules, websites, serverProblems],
  );
  const saveBlocked = tried && problems.length > 0;
  const errorFor = (field: Problem["field"], app?: string) =>
    tried ? problems.find((p) => p.field === field && p.app === app)?.message : undefined;

  /** Asked by every button that saves to GitHub: whether it may go on. If not, the page now says what is missing. */
  function checkBeforeSave() {
    // The list of problems must stand before the focus moves, or it pushes the field out of view.
    flushSync(() => setTried(true));
    if (problems.length === 0) return true;
    focusFirstProblem();
    return false;
  }

  /** Brings one control into view, whatever tab or closed part it stands in, and gives it the focus. */
  function goTo(id: string) {
    const target = root.current?.querySelector<HTMLElement>(`[id="${id}"]`);
    if (!target) return;
    flushSync(() => {
      // The search fields stand below the text, which the preview hides.
      if (target.closest(`[data-testid="seo"]`)) setView("write");
      if (id === "post-canonical" || id === "post-schema") setSeoTab("advanced");
      else if (id === "post-slug" || id === "post-description") setSeoTab("general");
    });
    for (let part = target.closest("details"); part; part = part.parentElement?.closest("details") ?? null)
      part.open = true;
    target.focus();
    // In the middle, so the label above and the message below the field are both seen.
    target.scrollIntoView?.({ block: "center" });
  }

  /** The title and the text come first on the page; the other controls are asked for in the order they stand there. */
  function focusFirstProblem() {
    const about = (field: Problem["field"]) => problems.some((p) => p.field === field);
    if (about("title") || about("body")) flushSync(() => setView("write"));
    if (about("body") && !about("title")) {
      bodyHandle.current?.focus();
      return;
    }
    const controls = problems.map((p) => `[id="${controlOf(p)}"]`).join(",");
    const target = root.current?.querySelector<HTMLElement>(controls);
    if (target) goTo(target.id);
  }

  const coverImage = images.find((m) => imageAddress(site, app.slug, m) === fields.cover);
  const words = wordCount(body);
  const descriptionMax = rules.description.max;
  const shownTitle = fields.title.trim() || t.noTitle;
  const mainWebsite = perWebsite ? websites?.list.find((w) => w.slug === appSlug) : undefined;
  const canChangeLink = canWrite && !(perWebsite && liveLocked);
  const onAdd = canAddCategories ? addCategory : undefined;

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
  const justSaved = status.kind === "github" && status.at !== undefined;
  // One primary action on the page: Publish while the post is not out and the member may publish it, else Save.
  const saveIsMain = postStatus === "visible" || !canPublish;
  const barNote = !canWrite
    ? canTakeBack
      ? t.reviewLocked
      : t.readOnly
    : liveLocked
      ? t.saveBlockedVisible
      : null;

  return (
    <div ref={root} data-fill className="@container bg-surface">
      <div className="@3xl:flex @3xl:h-[calc(100dvh-3.5rem-var(--foot,0px))] @3xl:flex-col">
        <div className="flex flex-none flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-2">
          <div className="flex min-w-0 flex-[1_1_18rem] items-center gap-3">
            <a
              href="/posts"
              className="-ml-1 inline-flex min-h-8 flex-none items-center gap-1 rounded-md pr-2 text-sm text-text-2 no-underline hover:bg-hover hover:text-text active:bg-pressed touch:min-h-tap"
            >
              <ChevronLeftIcon size={18} />
              {t.back}
            </a>
            <h1 className="min-w-0 truncate font-sans text-sm font-strong" title={savedTitle}>
              {savedTitle}
            </h1>
            <span className="flex-none">
              <Badge>{blogText.statuses[postStatus]}</Badge>
            </span>
          </div>
          <div className="flex flex-auto flex-wrap items-center justify-end gap-x-3 gap-y-2">
            <span
              role="status"
              aria-live="polite"
              data-testid="autosave-status"
              className={`mr-auto text-xs @3xl:mr-0 ${
                status.kind === "error" ? "text-crit" : justSaved ? "text-ok" : "text-text-2"
              }`}
            >
              {statusText}
            </span>
            <ModeSwitch
              label={t.viewLabel}
              options={[
                ["write", t.write],
                ["preview", t.preview],
              ]}
              value={view}
              onChange={setView}
            />
            {offersMinorEdit ? (
              <label className="flex min-h-8 items-center gap-2 text-sm touch:min-h-tap">
                <input
                  type="checkbox"
                  className="size-4 flex-none touch:size-5"
                  checked={minorEdit}
                  disabled={saving}
                  onChange={(e) => setMinorEdit(e.target.checked)}
                />
                {t.minorEdit}
              </label>
            ) : null}
            {canWrite ? (
              <Button
                type="button"
                variant={saveIsMain ? "primary" : "default"}
                disabled={saving || liveLocked}
                aria-disabled={saveBlocked || undefined}
                aria-describedby={saveBlocked && !liveLocked ? "save-blocked" : undefined}
                onClick={() => checkBeforeSave() && void saveToGithub()}
              >
                {saving ? t.saving2 : t.save}
              </Button>
            ) : null}
          </div>
        </div>

        {barNote || saveError || saveBlocked ? (
          <div className="grid flex-none gap-1 border-b border-border bg-surface-2 px-4 py-2 text-sm">
            {barNote ? <p>{barNote}</p> : null}
            {saveBlocked && canWrite && !liveLocked ? (
              <p id="save-blocked">{t.problemsCount(problems.length)}</p>
            ) : null}
            {saveError ? (
              <p role="alert" className="text-crit" data-testid="save-note">
                {saveError}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="@3xl:grid @3xl:min-h-0 @3xl:flex-1 @3xl:grid-cols-[minmax(0,1fr)_20rem]">
          {/* Both columns are "relative": the hidden labels inside are absolute and would make the page itself scroll. */}
          {/* In Preview nothing in here takes the focus, so the scrolling part does: the keyboard can still move it. */}
          <div
            tabIndex={view === "preview" ? 0 : undefined}
            className="relative min-w-0 -outline-offset-2 @3xl:overflow-y-auto"
          >
            <div className="mx-auto grid max-w-[47rem] gap-6 px-4 pt-6 pb-10 @3xl:px-6 @3xl:pt-10 @3xl:pb-16">
              {conflict ? (
                <ConflictPanel
                  conflict={conflict}
                  busy={saving}
                  onKeepMine={() =>
                    void saveToGithub({ overwrite: { theirsSha: conflict.theirs?.sha ?? null } })
                  }
                  onUseTheirs={() => void saveToGithub({ take: "github" })}
                  onLater={() => setConflict(null)}
                />
              ) : null}

              <section
                aria-label={t.write}
                className={`min-w-0 content-start gap-4 ${view === "write" ? "grid" : "hidden"}`}
              >
                <TitleField
                  value={fields.title}
                  readOnly={!canWrite}
                  autoFocus={canWrite && !onGithub && initial.fields.title === ""}
                  error={errorFor("title")}
                  onChange={setTitle}
                  onLeave={() => bodyHandle.current?.focus()}
                />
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
                  stats={
                    <>
                      <span data-testid="word-count">{t.words(words)}</span>
                      <span data-testid="reading-time">{t.readingTime(readingMinutes(body))}</span>
                    </>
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
                <div className="grid gap-1">
                  <label className="flex min-h-8 items-center gap-2 text-sm font-medium touch:min-h-tap">
                    <input
                      type="checkbox"
                      className="size-4 flex-none touch:size-5"
                      checked={fields.showContents}
                      disabled={!canWrite}
                      aria-describedby="post-contents-help"
                      onChange={(e) => setField("showContents", e.target.checked)}
                    />
                    {t.contentsLabel}
                  </label>
                  <p id="post-contents-help" className="text-xs text-text-2">
                    {t.contentsHelp}
                  </p>
                </div>
                <SeoBox
                  site={site}
                  app={appSlug}
                  fields={fields}
                  body={body}
                  coverSrc={coverImage ? (coverImage.thumbUrl ?? coverImage.fileUrl) : null}
                  canWrite={canWrite}
                  canChangeLink={canChangeLink}
                  descriptionMax={descriptionMax}
                  descriptionHelp={
                    ai && canWrite ? (
                      <AiAssist
                        csrfToken={csrfToken}
                        ai={ai}
                        fieldLabel={t.descriptionLabel}
                        field={descriptionField}
                        app={appSlug}
                        maxChars={descriptionMax ?? SEARCH_DESCRIPTION_MAX}
                        testId="ai-description"
                      />
                    ) : null
                  }
                  tab={seoTab}
                  onTab={setSeoTab}
                  errorFor={errorFor}
                  onChange={setField}
                />
              </section>

              <section aria-label={t.previewTitle} className={view === "preview" ? "min-w-0" : "hidden"}>
                <article className="post-preview" data-testid="preview">
                  <header>
                    <p className="post-preview-title">{shownTitle}</p>
                    <p className="post-preview-meta">
                      {fields.date}, {t.readingTime(readingMinutes(body))}
                    </p>
                  </header>
                  {body.trim() ? (
                    <div className="post-preview-body" dangerouslySetInnerHTML={{ __html: html }} />
                  ) : (
                    <p className="mt-6 text-text-2">{t.previewEmpty}</p>
                  )}
                </article>
                <p className="mt-8 text-xs text-text-2">{t.previewNote}</p>
              </section>
            </div>
          </div>

          <section
            aria-label={t.settings}
            className="relative min-w-0 border-t border-border @3xl:overflow-y-auto @3xl:border-t-0 @3xl:border-l"
          >
            {tried && problems.length > 0 ? (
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
            ) : null}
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
              viewUrl={viewUrl}
              ready={problems.length === 0}
              onGithub={onGithub}
              branch={branch}
              onCommitted={committed}
            >
              {author ? <AuthorField postId={postId} csrfToken={csrfToken} author={author} /> : null}
            </VisibilityPanel>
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
            <Fold title={t.coverTitle} testId="cover" startsOpen>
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
                <div className="grid gap-1 rounded-md border border-dashed border-input-border p-4 text-center">
                  <p className="text-sm">{t.coverNone}</p>
                  <p className="text-xs text-text-2">{t.coverHelp}</p>
                </div>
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
                      {...coverAi}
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
            </Fold>

            <Fold title={t.filingTitle} testId="website" startsOpen>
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
              {mainWebsite ? (
                <div className="grid gap-4 @xl:grid-cols-2 @3xl:grid-cols-1">
                  <WebsiteWords
                    key={appSlug}
                    website={mainWebsite}
                    value={fields}
                    readOnly={!canWrite || liveLocked}
                    errorFor={errorFor}
                    onAdd={onAdd}
                    onChange={(change) => changeWebsites((f) => ({ ...f, ...change }))}
                  />
                </div>
              ) : (
                <div className="grid gap-4 @xl:grid-cols-2 @3xl:grid-cols-1">
                  <TagsField
                    id="post-tags"
                    tags={fields.tags}
                    note={site?.sent.tags ? undefined : t.notOnSite(`${t.tagsLabel} are`)}
                    readOnly={!canWrite}
                    onChange={(tags) => setField("tags", tags)}
                  />
                  <Field id="post-date" label={t.dateLabel} error={errorFor("date")}>
                    <Input
                      type="date"
                      value={fields.date}
                      readOnly={!canWrite}
                      onChange={(e) => setField("date", e.target.value)}
                    />
                  </Field>
                </div>
              )}
              <div className="grid justify-items-start">
                <p className="text-sm">{t.linkLabel}</p>
                <p className="text-sm text-text-2 [overflow-wrap:anywhere]" data-testid="post-link">
                  {linkOf(site, appSlug, fields.slug)}
                </p>
                {canChangeLink ? (
                  <Button variant="plain" className="-ms-3" onClick={() => goTo("post-slug")}>
                    {t.linkChange}
                  </Button>
                ) : null}
              </div>
            </Fold>

            {websites && showWebsites ? (
              <WebsitesPanel
                main={appSlug}
                site={site}
                websites={websites}
                fields={fields}
                canWrite={canWrite && !liveLocked}
                inStudio={perWebsite}
                errorFor={errorFor}
                onAdd={onAdd}
                onChange={changeWebsites}
              />
            ) : null}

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
