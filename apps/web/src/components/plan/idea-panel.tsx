"use client";

import type { PlanKind } from "@studio/core/plan/access";
import type { Stage } from "@studio/core/plan/stage";
import { Badge, Button } from "@studio/ui";
import { useId, useState, type FormEvent, type RefObject } from "react";
import { autopilotText, draftText, planText as t } from "../../lib/plan-text";
import type { AutopilotNote } from "./autopilot-model";
import { draftTargets } from "./draft-model";
import type { AiChoice } from "../ai/use-ai-choice";
import type { DraftContext, SavedDraft } from "./draft-with-ai";
import { IdeaEditor, type IdeaEditorHandle } from "./idea-editor";
import { ideaBody, IdeaFields, type IdeaDraft } from "./idea-fields";

export type IdeaItem = {
  id: string;
  /** The first line of the text, plain, for cards. */
  title: string;
  /** Where the idea stands, read from the posts made from it. */
  stage: Stage;
  /** Markdown, for the editor. */
  text: string;
  /** The same text as safe HTML, made on the server. */
  html: string;
  kind: PlanKind;
  appSlug: string | null;
  appName: string | null;
  topics: string[];
  /** "2027-03", "2027-03-14" or null. */
  plannedFor: string | null;
  /** "Sun 14" when the idea has a fixed day. */
  dayLabel: string | null;
  postId: string | null;
  /** Where the blog post stands, for example "Scheduled for 14 Mar 2027, 09:00". */
  postState: string | null;
  socialPostId: string | null;
  socialState: string | null;
  /** The doc with its brief, when the member may open it. */
  briefId: string | null;
  skillId: string | null;
  /** What Autopilot does with it; null where it has no part in it. */
  autopilot: AutopilotNote | null;
  author: string;
};

export type Call = (
  key: string,
  method: "POST" | "PATCH" | "DELETE",
  path: string,
  body: unknown,
  /** Where the reason goes when it is refused; without it, into the notice above the plan. */
  refused?: (reason: string) => void,
) => Promise<SavedDraft | null>;

/** What the panel tells the page when it is done: the notice, and what changed. */
export type Done = (
  text: string,
  tone?: "ok" | "warn",
  after?: { changed?: IdeaDraft; deleted?: boolean },
) => void;

export const STAGE_TONE = {
  idea: "neutral",
  drafting: "info",
  scheduled: "ok",
  published: "neutral",
  failed: "crit",
} as const;

const link = "inline-flex min-h-7 items-center text-sm text-link underline touch:min-h-tap";

export const draftOf = (i: IdeaItem): IdeaDraft => ({
  text: i.text,
  kind: i.kind,
  app: i.appSlug ?? "",
  month: i.plannedFor?.slice(0, 7) ?? "",
  day: i.plannedFor && i.plannedFor.length > 7 ? i.plannedFor : "",
  topics: i.topics.join(", "),
  skill: i.skillId ?? "",
});

export const blogHref = (id: string) => `/posts/${id}`;
export const socialHref = (id: string) => `/compose?post=${id}`;

/** The id of an idea's element on the page. */
export const ideaElement = (id: string) => `idea-${id}`;

/** Why an idea was not saved, inside its form. It goes away with the next change to the form. */
export function Refusal({ reason }: { reason: string }) {
  return reason ? (
    <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-sm font-medium text-crit">
      {reason}
    </p>
  ) : null;
}

/** The form of a new idea, inside the side panel. */
export function NewIdea({
  draft,
  set,
  refusal,
  busy,
  apps,
  kinds,
  skills,
  today,
  editor,
  onSubmit,
}: {
  draft: IdeaDraft;
  set: (patch: Partial<IdeaDraft>) => void;
  refusal: string;
  busy: string | null;
  apps: { slug: string; name: string }[];
  kinds: PlanKind[];
  skills: DraftContext["skills"];
  today: string;
  editor: RefObject<IdeaEditorHandle | null>;
  onSubmit: (e: FormEvent) => void;
}) {
  const uid = useId();
  return (
    <form onSubmit={onSubmit} className="grid gap-4 p-4" data-testid="idea-panel">
      <IdeaEditor
        ref={editor}
        id={`${uid}-text`}
        label={t.ideaLabel}
        help={t.ideaHelp}
        value={draft.text}
        onChange={(text) => set({ text })}
      />
      <IdeaFields id={uid} draft={draft} set={set} apps={apps} kinds={kinds} skills={skills} today={today} />
      <Refusal reason={refusal} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={busy !== null}>
          {busy === "add" ? t.saving : t.save}
        </Button>
      </div>
    </form>
  );
}

/** An idea opened in the side panel: its text, where it belongs, and what can be done with it. */
export function OpenIdea({
  idea: i,
  can,
  kinds,
  drafting,
  apps,
  today,
  busy,
  call,
  edit,
  setEdit,
  onWrite,
  onDone,
}: {
  idea: IdeaItem;
  can: { blog: boolean; social: boolean; docs: boolean };
  kinds: PlanKind[];
  /** What drafting with AI needs; the member may use it only when `ai` is set. */
  drafting: DraftContext<AiChoice | null>;
  apps: { slug: string; name: string }[];
  today: string;
  busy: string | null;
  call: Call;
  /** The change being written, kept by the page, so closing the panel loses nothing. */
  edit: IdeaDraft | null;
  setEdit: (draft: IdeaDraft | null) => void;
  /** Opens the screen that writes the post with AI. */
  onWrite: () => void;
  onDone: Done;
}) {
  const uid = useId();
  // The notice of the page is behind the panel, so a refusal is shown here.
  const [refusal, setRefusal] = useState("");
  const [confirming, setConfirming] = useState(false);
  const disabled = busy !== null;

  if (edit) {
    const set = (patch: Partial<IdeaDraft>) => {
      setEdit({ ...edit, ...patch });
      setRefusal("");
    };
    return (
      <div className="grid gap-3 p-4" data-testid="idea-panel">
        <IdeaEditor
          id={`${uid}-t`}
          label={t.ideaLabel}
          value={edit.text}
          onChange={(text) => set({ text })}
        />
        <IdeaFields
          id={uid}
          draft={edit}
          set={set}
          apps={apps}
          kinds={kinds}
          skills={drafting.skills}
          today={today}
          stored={i.plannedFor}
        />
        <Refusal reason={refusal} />
        <div className="flex gap-2">
          <Button
            variant="primary"
            disabled={disabled}
            onClick={async () => {
              setRefusal("");
              if (await call(`edit-${i.id}`, "PATCH", `/api/ideas/${i.id}`, ideaBody(edit), setRefusal)) {
                setEdit(null);
                onDone(t.changed, "ok", { changed: edit });
              }
            }}
          >
            {t.saveChanges}
          </Button>
          <Button
            onClick={() => {
              setEdit(null);
              setRefusal("");
            }}
          >
            {t.cancel}
          </Button>
        </div>
      </div>
    );
  }

  const saveAutopilot = async (value: boolean | null) => {
    setRefusal("");
    if (await call(`autopilot-${i.id}`, "PATCH", `/api/ideas/${i.id}`, { autopilot: value }, setRefusal))
      onDone(value === false ? autopilotText.willNotWrite : autopilotText.willWrite);
  };
  const targets = drafting.ai ? draftTargets(i, can) : [];
  const forBlog = can.blog && i.kind !== "social";
  const skill = drafting.skills.find((s) => s.id === i.skillId);
  const day = i.plannedFor && i.plannedFor.length > 7 ? `&day=${i.plannedFor}` : "";
  return (
    <div className="grid gap-3 p-4" data-testid="idea-panel">
      <div>
        <Badge tone={STAGE_TONE[i.stage]}>{t.stages[i.stage]}</Badge>
      </div>
      {/* The server renders this from Markdown with raw HTML switched off. */}
      <div className="idea-text max-w-[75ch] text-text" dangerouslySetInnerHTML={{ __html: i.html }} />
      <p className="text-xs text-text-2">
        {i.dayLabel ? <span className="font-medium text-text">{i.dayLabel} · </span> : null}
        {[
          i.appName ?? t.noApp,
          t.kindWords[i.kind],
          ...i.topics.map((x) => `#${x}`),
          skill?.name ?? "",
          i.author ? t.by(i.author) : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <PostLinks idea={i} />
      {i.autopilot ? <Autopilot note={i.autopilot} disabled={disabled} save={saveAutopilot} /> : null}
      <Refusal reason={refusal} />
      <div className="flex flex-wrap items-center gap-2">
        {can.social && i.kind !== "blog" && !i.socialPostId ? (
          <Button
            disabled={disabled}
            onClick={async () => {
              setRefusal("");
              const r = await call(`social-${i.id}`, "POST", `/api/ideas/${i.id}/to-social`, {}, setRefusal);
              if (r?.id) window.location.assign(`/compose?post=${r.id}${day}`);
            }}
          >
            {t.toSocial}
          </Button>
        ) : null}
        {!forBlog || i.postId ? null : i.appSlug ? (
          <Button
            disabled={disabled}
            onClick={async () => {
              setRefusal("");
              const r = await call(`blog-${i.id}`, "POST", `/api/ideas/${i.id}/to-post`, {}, setRefusal);
              if (r?.id) window.location.assign(`/posts/${r.id}`);
            }}
          >
            {t.toBlog}
          </Button>
        ) : (
          <span className="text-xs text-text-2">{t.blogNeedsApp}</span>
        )}
        {targets.length > 0 ? (
          <Button disabled={disabled} onClick={onWrite}>
            {draftText.open}
          </Button>
        ) : null}
        {can.docs && !i.briefId ? (
          <Button
            disabled={disabled}
            onClick={async () => {
              setRefusal("");
              const r = await call(`brief-${i.id}`, "POST", `/api/ideas/${i.id}/brief`, {}, setRefusal);
              if (r?.id) window.location.assign(`/docs/${r.id}`);
            }}
          >
            {t.writeBrief}
          </Button>
        ) : null}
        <Button variant="plain" disabled={disabled} onClick={() => setEdit(draftOf(i))}>
          {t.edit}
        </Button>
        {confirming ? (
          <>
            <Button
              variant="critical"
              disabled={disabled}
              onClick={async () => {
                setRefusal("");
                if (await call(`del-${i.id}`, "DELETE", `/api/ideas/${i.id}`, {}, setRefusal))
                  onDone(t.deleted, "ok", { deleted: true });
              }}
            >
              {t.confirmDelete}
            </Button>
            <Button onClick={() => setConfirming(false)}>{t.cancel}</Button>
          </>
        ) : (
          <Button variant="plain" disabled={disabled} onClick={() => setConfirming(true)}>
            {t.delete}
          </Button>
        )}
      </div>
    </div>
  );
}

/** What Autopilot does with an idea, and the choice about it. */
function Autopilot({
  note,
  disabled,
  save,
}: {
  note: AutopilotNote;
  disabled: boolean;
  save: (value: boolean | null) => void;
}) {
  const { action } = note;
  return (
    <section
      aria-label={autopilotText.heading}
      data-testid="idea-autopilot"
      className="grid gap-2 border-y border-border py-3"
    >
      <p className={`max-w-[75ch] text-sm ${note.tone === "failed" ? "text-crit" : "text-text"}`}>
        {note.text}
      </p>
      {action || note.mayLeaveOut ? (
        <div className="flex flex-wrap gap-2">
          {action ? (
            <Button disabled={disabled} onClick={() => save(action.value)}>
              {action.word}
            </Button>
          ) : null}
          {note.mayLeaveOut ? (
            <Button variant="plain" disabled={disabled} onClick={() => save(false)}>
              {autopilotText.leaveOut}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** The brief of an idea and the posts already made from it. */
export const PostLinks = ({ idea: i }: { idea: IdeaItem }) =>
  i.briefId || i.postId || i.socialPostId ? (
    <p className="flex flex-wrap gap-x-5 gap-y-1">
      {i.briefId ? <Linked href={`/docs/${i.briefId}`} label={t.openBrief} state={null} /> : null}
      {i.postId ? <Linked href={blogHref(i.postId)} label={t.openBlog} state={i.postState} /> : null}
      {i.socialPostId ? (
        <Linked href={socialHref(i.socialPostId)} label={t.openSocial} state={i.socialState} />
      ) : null}
    </p>
  ) : null;

/** The post made from an idea, with where it stands. */
function Linked({ href, label, state }: { href: string; label: string; state: string | null }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <a href={href} className={link}>
        {label}
      </a>
      {state ? <span className="text-xs text-text-2">{state}</span> : null}
    </span>
  );
}
