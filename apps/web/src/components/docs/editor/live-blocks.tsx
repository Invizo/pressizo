"use client";

import type { BlogName } from "@studio/core/docs/names";
import {
  DocLink,
  IdeaList,
  ideaKey,
  Picture,
  PostLink,
  TableView,
  type IdeaFilterRef,
} from "@studio/core/docs/schema";
import { Badge, Button, Input } from "@studio/ui";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useState, type FormEvent, type ReactNode } from "react";
import { formatInZone } from "@studio/core/blog/time";
import { docsText as t } from "../../../lib/docs-text";
import { hrefOf } from "../../../lib/docs-editor/names";
import { planText } from "../../../lib/plan-text";
import { STAGE_TONE } from "../../plan/idea-panel";
import { DocSign, titleIn } from "../doc-sign";
import { useDocs } from "../docs-context";
import { PostState } from "../post-state";
import { useEditorUse, useName } from "./editor-use";
import { TableBlock } from "./table-block";

/** Blocks that show what the Studio knows now: a post, another doc, a picture of Files, ideas of the content plan. */

const card = "rounded-lg bg-surface shadow-card";

function Block({ node, children, className }: NodeViewProps & { children: ReactNode; className?: string }) {
  const id = node.attrs.id as string | null;
  return (
    <NodeViewWrapper id={id ? `b-${id}` : undefined} contentEditable={false} className={className}>
      {children}
    </NodeViewWrapper>
  );
}

function StudioLink({
  href,
  children,
  className,
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  const { go } = useEditorUse();
  return (
    <a
      href={href}
      draggable={false}
      className={className}
      onClick={(e) => {
        e.preventDefault();
        go(href, e.metaKey || e.ctrlKey);
      }}
    >
      {children}
    </a>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => (
  <p className="rounded-lg bg-surface-2 px-3.5 py-2.5 text-sm text-text-2">{children}</p>
);

function PostCard(props: NodeViewProps) {
  const { kind, post } = props.node.attrs as { kind: "blog" | "social"; post: string };
  const found = useName(kind, post);
  const { apps, timeZone } = useDocs();
  if (found?.state !== "ok")
    return (
      <Block {...props}>
        <Quiet>
          {found ? (found.state === "gone" ? t.post.gone : t.post.notAllowed) : t.mention.loading}
        </Quiet>
      </Block>
    );
  const blog = kind === "blog" ? (found as BlogName) : null;
  return (
    <Block {...props} className={`${card} grid gap-1.5 px-3.5 py-3`}>
      <p className="font-strong [overflow-wrap:anywhere]">{found.title || t.post.untitled}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-2">
        <PostState kind={kind} status={found.status} />
        {found.scheduledAt ? (
          <span>{formatInZone(new Date(found.scheduledAt), timeZone, "EEE d MMM, HH:mm")}</span>
        ) : null}
        <span>{blog ? (apps.find((a) => a.slug === blog.app)?.name ?? blog.app) : t.pick.social}</span>
        <StudioLink
          href={hrefOf(kind, post)}
          data-print-hide=""
          className="ml-auto text-sm font-medium text-link underline underline-offset-3 touch:inline-flex touch:min-h-tap touch:items-center"
        >
          {t.post.open}
        </StudioLink>
      </div>
    </Block>
  );
}

function DocCard(props: NodeViewProps) {
  const id = props.node.attrs.doc as string;
  const found = useName("docs", id);
  const table = useDocs().docs.find((d) => d.id === id)?.table;
  if (found?.state !== "ok")
    return (
      <Block {...props}>
        <Quiet>{found ? t.docLink.gone : t.mention.loading}</Quiet>
      </Block>
    );
  return (
    <Block {...props}>
      <StudioLink
        href={hrefOf("doc", id)}
        className="-mx-1.5 flex min-h-8 items-center gap-2 rounded-md px-1.5 py-1 font-medium text-text no-underline hover:bg-hover touch:min-h-tap"
      >
        <DocSign table={table} size={18} />
        <span className="underline decoration-border decoration-1 underline-offset-4 [overflow-wrap:anywhere]">
          {titleIn({ title: found.title, table })}
        </span>
      </StudioLink>
    </Block>
  );
}

function PictureBlock(props: NodeViewProps) {
  const { media, alt } = props.node.attrs as { media: string; alt: string };
  const found = useName("media", media);
  if (found && found.state !== "ok")
    return (
      <Block {...props}>
        <Quiet>{found.state === "gone" ? t.picture.gone : t.picture.notAllowed}</Quiet>
      </Block>
    );
  const { width = null, height = null } = found ?? {};
  return (
    <Block {...props} className="grid justify-items-start gap-1.5">
      <img
        src={`/api/media/${media}/file`}
        alt={alt}
        width={width ?? undefined}
        height={height ?? undefined}
        draggable={false}
        className={
          "h-auto max-h-[70dvh] w-auto max-w-full rounded-md bg-surface-2 object-contain " +
          (width ? "" : "aspect-video w-full")
        }
      />
      <span className="text-sm text-text-2">{alt || t.picture.noWords}</span>
    </Block>
  );
}

const plannedWords = (day: string | null, exact: boolean) =>
  day ? formatInZone(new Date(`${day}T12:00:00Z`), "UTC", exact ? "EEE d MMM" : "MMMM yyyy") : t.ideas.noDate;

function IdeasBlock(props: NodeViewProps) {
  const { app, month, topic } = props.node.attrs as IdeaFilterRef;
  const filter = { app, month, topic };
  const found = useName("ideas", ideaKey(filter));
  const { apps, csrfToken } = useDocs();
  const { names } = useEditorUse();
  const [words, setWords] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const parts = [
    app ? (apps.find((a) => a.slug === app)?.name ?? app) : "",
    month ? formatInZone(new Date(`${month}-15T12:00:00Z`), "UTC", "MMMM yyyy") : "",
    topic ?? "",
  ].filter(Boolean);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!words?.trim() || busy) return;
    setBusy(true);
    setProblem("");
    try {
      const res = await fetch("/api/ideas", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({
          text: words,
          appSlug: app,
          topics: topic ? [topic] : [],
          plannedFor: month,
        }),
      });
      if (res.ok) {
        setWords("");
        await names.refresh();
      } else setProblem(((await res.json().catch(() => ({}))) as { message?: string }).message ?? t.failed);
    } catch {
      setProblem(t.failed);
    }
    setBusy(false);
  }

  if (found?.state !== "ok")
    return (
      <Block {...props}>
        <Quiet>{found ? t.ideas.notAllowed : t.mention.loading}</Quiet>
      </Block>
    );
  const query = new URLSearchParams();
  if (app) query.set("app", app);
  if (month) query.set("month", month);
  if (topic) query.set("topic", topic);
  return (
    <Block {...props} className={`${card} px-3.5 py-3`}>
      <p className="font-strong">{t.ideas.of(parts)}</p>
      {found.ideas.length === 0 ? <p className="mt-1 text-sm text-text-2">{t.ideas.empty}</p> : null}
      <ul className="m-0 list-none divide-y divide-border p-0">
        {found.ideas.map((idea) => (
          <li key={idea.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
            <StudioLink
              href={`/plan?idea=${idea.id}`}
              className="min-w-[min(100%,16rem)] flex-1 [overflow-wrap:anywhere] hover:underline touch:inline-flex touch:min-h-tap touch:items-center"
            >
              {idea.text}
            </StudioLink>
            <span className="text-xs text-text-2">{plannedWords(idea.plannedOn, idea.plannedExact)}</span>
            <Badge tone={STAGE_TONE[idea.stage]}>{planText.stages[idea.stage]}</Badge>
          </li>
        ))}
      </ul>
      {found.more > 0 ? <p className="text-xs text-text-2">{t.ideas.more(found.more)}</p> : null}
      {words !== null ? (
        <form onSubmit={(e) => void add(e)} className="mt-1 flex flex-wrap gap-2" data-print-hide="">
          <Input
            autoFocus
            aria-label={t.ideas.addField}
            placeholder={t.ideas.addField}
            value={words}
            maxLength={500}
            className="min-w-40 flex-1"
            onChange={(e) => setWords(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setWords(null)}
          />
          <Button type="submit" variant="primary" disabled={busy || !words.trim()}>
            {busy ? t.ideas.adding : t.ideas.add}
          </Button>
        </form>
      ) : null}
      {problem ? (
        <p role="alert" className="mt-1 text-sm text-crit">
          {problem}
        </p>
      ) : null}
      <div className="mt-1 flex flex-wrap gap-x-4 text-sm" data-print-hide="">
        {words === null ? (
          <button
            type="button"
            onClick={() => setWords("")}
            className="min-h-7 font-medium text-link hover:underline touch:min-h-tap"
          >
            {t.ideas.add}
          </button>
        ) : null}
        <StudioLink
          href={`/plan?${query}`}
          className="inline-flex min-h-7 items-center font-medium text-link underline underline-offset-3 touch:min-h-tap"
        >
          {t.ideas.openPlan}
        </StudioLink>
      </div>
    </Block>
  );
}

/** A field inside a block is a field: the editor leaves its keys and clicks alone. */
const ownFields = {
  stopEvent: ({ event }: { event: Event }) =>
    event.target instanceof Element && event.target.closest("input, button, form") !== null,
};

export const liveBlocks = [
  Picture.extend({ addNodeView: () => ReactNodeViewRenderer(PictureBlock) }),
  DocLink.extend({ addNodeView: () => ReactNodeViewRenderer(DocCard) }),
  PostLink.extend({ addNodeView: () => ReactNodeViewRenderer(PostCard) }),
  IdeaList.extend({ addNodeView: () => ReactNodeViewRenderer(IdeasBlock, ownFields) }),
  // Everything in a table is its own: its keys, its clicks and what is dragged in it.
  TableView.extend({ addNodeView: () => ReactNodeViewRenderer(TableBlock, { stopEvent: () => true }) }),
];
