"use client";

import type { DocNames } from "@studio/core/docs/names";
import { isBlockId, type DocJson } from "@studio/core/docs/schema";
import type { DocNews } from "@studio/core/docs/steps";
import { useToast } from "@studio/ui";
import { Extension, type Editor } from "@tiptap/core";
import { Slice, type Node as DocNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { TextSelection } from "@tiptap/pm/state";
import { Step } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor } from "@tiptap/react";
import { useRouter } from "next/navigation";
import { collab } from "prosemirror-collab";
import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from "react";
import { docCall } from "../../../lib/docs-api";
import {
  addLineBelow,
  currentUnit,
  insertNode,
  TEXT_KINDS,
  turnInto,
  type TextKind,
  type Unit,
} from "../../../lib/docs-editor/blocks";
import type { AddKind } from "../../../lib/docs-editor/add-list";
import { keepSteps, letGo } from "../../../lib/docs-editor/kept";
import { docKeys } from "../../../lib/docs-editor/keys";
import { NamesStore } from "../../../lib/docs-editor/names";
import { newToggles, openAround } from "../../../lib/docs-editor/node-views";
import { cleanPasted, looksLikeMarkdown } from "../../../lib/docs-editor/paste";
import {
  ask,
  asking,
  blockNumbers,
  carets,
  caretsKey,
  commentMarks,
  commentsKey,
  hints,
  type AskingKeys,
  type Caret,
} from "../../../lib/docs-editor/plugins";
import { docPort } from "../../../lib/docs-editor/port";
import { DocSync, type Kept, type SaveState } from "../../../lib/docs-editor/sync";
import { docsText as t } from "../../../lib/docs-text";
import { uploadImage } from "../../../lib/upload-image";
import { tablesText } from "../../../lib/tables-text";
import { useDocs } from "../docs-context";
import { PickTable } from "../table/pick-table";
import { AskingList } from "./asking-list";
import { BlockHandle, unitById } from "./block-handle";
import { BlockSheet, useBlockMenu } from "./block-menu";
import { EditorUseProvider, type EditorUse } from "./editor-use";
import { MarksBar } from "./marks-bar";
import { PhoneBar } from "./phone-bar";
import { IdeasDialog, PickDialog, PictureDialog, PictureWords } from "./pick-dialogs";
import { useTouch } from "./placed";
import { shownExtensions } from "./shown-extensions";
import { nameFirst } from "./table-block";

export type Start = { body: DocJson; version: number; client: string; kept: Kept | null };

export type DocTextHandle = {
  editor: Editor | null;
  names: NamesStore;
  /** Sends everything that waits. False when it could not be saved. */
  flush: () => Promise<boolean>;
  /** Asks the server again now, for example after a version was brought back. */
  again: () => void;
  focus: (at?: "start") => void;
  /** Shows a block, also one in a closed toggle. False when it is not there any more. */
  show: (blockId: string) => boolean;
};

type Props = {
  docId: string;
  start: Start;
  names: DocNames;
  locked: boolean;
  /** Open comments of each block. */
  comments: Map<string, number>;
  onSave: (state: SaveState) => void;
  onNews: (news: Omit<DocNews, "ok" | "steps">, askedAt: number) => void;
  onOver: (reason: "too_far" | "locked" | "gone", text: DocJson) => void;
  onEmpty: (empty: boolean) => void;
  onComment: (blockId: string | null) => void;
  onTitle: () => void;
};

const NAMES_EVERY = 30_000;
type Asked =
  { what: "picture" | "docLink" | "post" | "ideas" | "tableView" } | { what: "change"; unit: Unit } | null;

/** A click below the last block writes there, also when that block is a picture, a table or a note. */
function lineAtEnd(view: EditorView, y: number): boolean {
  const { doc, schema, tr } = view.state;
  const last = view.dom.lastElementChild;
  if (!last || y <= last.getBoundingClientRect().bottom || doc.lastChild!.type.name === "paragraph")
    return false;
  const at = doc.content.size;
  tr.insert(at, schema.nodes.paragraph!.create());
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
  return true;
}

/** The blocks of tables in a text, by their table. */
function tablesIn(doc: DocNode): Map<string, { node: DocNode; pos: number }> {
  const found = new Map<string, { node: DocNode; pos: number }>();
  doc.descendants((node, pos) => {
    if (node.type.name === "tableView") found.set(node.attrs.table as string, { node, pos });
    return !node.isTextblock;
  });
  return found;
}

export const DocText = forwardRef<DocTextHandle, Props>(function DocText(
  { docId, start, names: givenNames, locked, comments, onSave, onNews, onOver, onEmpty, onComment, onTitle },
  ref,
) {
  const { csrfToken, memberId, timeZone, canUpload, newDoc, docs, reload } = useDocs();
  const { show: say } = useToast();
  const router = useRouter();
  const touch = useTouch();
  const listId = useId();
  const frame = useRef<HTMLDivElement>(null);
  const exit = useRef<HTMLDivElement>(null);
  const [linking, setLinking] = useState(false);
  const [menuFor, setMenuFor] = useState<Unit | null>(null);
  const [asked, setAsked] = useState<Asked>(null);
  const editable = useRef(!locked);
  editable.current = !locked;
  const out = useRef({ onSave, onNews, onOver, onEmpty, onComment, onTitle });
  out.current = { onSave, onNews, onOver, onEmpty, onComment, onTitle };
  const sync = useRef<DocSync | null>(null);

  const [names] = useState(
    () =>
      new NamesStore(givenNames, async () => {
        const answer = await docCall<{ names: DocNames }>(`/${docId}/names`, csrfToken);
        return answer.ok ? answer.data.names : null;
      }),
  );
  const keys = useMemo<AskingKeys>(() => ({ onKey: null, listId }), [listId]);
  const day = useMemo(() => ({ zone: timeZone, now: new Date() }), [timeZone]);

  const goRef = useRef<EditorUse["go"]>(() => {});
  goRef.current = (href, newTab) => {
    if (newTab || !href.startsWith("/")) window.open(href, "_blank", "noopener,noreferrer");
    else router.push(href);
  };

  const editor = useEditor({
    extensions: [
      ...shownExtensions({ names, day, go: (href, tab) => goRef.current(href, tab) }),
      docKeys({
        menu: setMenuFor,
        comment: (unit) => out.current.onComment(unit.node.attrs.id as string),
        link: () => setLinking(true),
        leave: () => exit.current?.focus(),
        title: () => out.current.onTitle(),
      }),
      Extension.create({
        name: "docParts",
        priority: 1100,
        addProseMirrorPlugins: () => [
          asking(keys),
          collab({ version: start.kept?.version ?? start.version, clientID: start.client }),
          blockNumbers(),
          newToggles(),
          hints(() => editable.current),
          carets(),
          commentMarks((id) => out.current.onComment(id)),
        ],
      }),
    ],
    content: (start.kept?.base as DocJson | undefined) ?? start.body,
    editable: !locked,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": t.page.textLabel,
        "aria-describedby": "doc-text-leave",
        class: "doc-text outline-none",
        spellcheck: "true",
      },
      transformPastedHTML: (html) => {
        const cleaned = cleanPasted(html);
        if (cleaned.pictures) say({ title: t.picture.pasted, group: "paste" });
        return cleaned.html;
      },
      handlePaste: (view, event) => paste(view.state, event),
      handleDrop: (_view, event, _slice, moved) => {
        const files = [...(event.dataTransfer?.files ?? [])];
        if (moved || files.length === 0) return false;
        void upload(files);
        return true;
      },
      handleClick: (view, _pos, event) => {
        if (event.target === view.dom && view.editable && lineAtEnd(view, event.clientY)) return true;
        const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
        // While the text can be changed a click puts the caret into the link, and the link then offers to be opened.
        if (!link || !view.dom.contains(link) || (view.editable && !event.metaKey && !event.ctrlKey))
          return false;
        event.preventDefault();
        goRef.current(link.getAttribute("href")!, event.metaKey || event.ctrlKey);
        return true;
      },
      handleDOMEvents: {
        click: (_view, event) => {
          // The address of a link in the text is never followed by the browser itself. A table has its own links.
          const link = (event.target as Element).closest("a[href]");
          if (link && !link.closest("[data-own-links]")) event.preventDefault();
          return false;
        },
      },
    },
    onUpdate: ({ editor: e }) => {
      sync.current?.changed();
      out.current.onEmpty(isEmptyDoc(e.state));
    },
    onTransaction: ({ transaction }) => {
      // Only what this member did, and not what came from the others.
      if (!transaction.docChanged || transaction.getMeta("addToHistory") === false) return;
      if (transaction.getMeta("history$") || transaction.getMeta("collab$")) return;
      tablesGone.current(transaction);
    },
  });

  const editorRef = useRef(editor);
  editorRef.current = editor;

  /** A table goes with its last block, with every row in it. That is more than a line of text, so it is said. */
  const tablesGone = useRef((_: Transaction) => {});
  tablesGone.current = (transaction) => {
    const before = tablesIn(transaction.before);
    if (before.size === 0) return;
    const after = tablesIn(transaction.doc);
    for (const [table, { node, pos }] of before) {
      if (after.has(table)) continue;
      say({
        title: tablesText.taken(docs.find((d) => d.id === table)?.title || tablesText.untitled),
        description: tablesText.takenAbout,
        group: "table",
        action: {
          label: tablesText.rows.undo,
          altText: tablesText.takenUndo,
          onSelect: () => {
            const e = editorRef.current;
            if (!e || e.isDestroyed || tablesIn(e.state.doc).has(table)) return;
            const { tr } = e.state;
            const $at = tr.doc.resolve(Math.min(pos, tr.doc.content.size));
            e.view.dispatch(tr.insert($at.depth > 0 ? $at.before(1) : $at.pos, node).scrollIntoView());
            void settled();
          },
        },
      });
      void settled();
    }
  };
  /** The tree of docs, once the server knows which tables this text shows. */
  const settled = async () => {
    // The step is made after this, and only then there is something to send.
    await new Promise((done) => setTimeout(done));
    if (await sync.current?.flush()) await reload();
  };

  /** A paste that needs more than the schema: an address, Markdown, or a picture. */
  function paste(state: EditorState, event: ClipboardEvent): boolean {
    const data = event.clipboardData;
    const e = editorRef.current;
    if (!data || !e) return false;
    const files = [...data.files].filter((f) => f.type.startsWith("image/"));
    if (files.length > 0 && !data.types.includes("text/html")) {
      void upload(files);
      return true;
    }
    const plain = data.getData("text/plain").trim();
    if (/^(https?:\/\/|mailto:)\S+$/i.test(plain) && plain.length <= 2000) {
      const own = plain.startsWith(`${location.origin}/docs/`)
        ? docs.find((d) => plain.startsWith(`${location.origin}/docs/${d.id}`))
        : undefined;
      const { from, to, empty } = state.selection;
      if (!empty) e.chain().focus().setMark("link", { href: plain }).run();
      else if (own && own.id !== docId) {
        names.learn("docs", own.id, { state: "ok", title: own.title });
        e.chain()
          .focus()
          .insertContent({ type: "mention", attrs: { kind: "doc", id: own.id } })
          .run();
      } else
        e.view.dispatch(
          state.tr.replaceWith(
            from,
            to,
            state.schema.text(plain, [state.schema.marks.link!.create({ href: plain })]),
          ),
        );
      return true;
    }
    if (!data.types.includes("text/html") && looksLikeMarkdown(plain)) {
      void import("@studio/core/docs/markdown").then(({ markdownToDoc }) => {
        const doc = state.schema.nodeFromJSON(markdownToDoc(plain));
        const { tr } = e.state;
        e.view.dispatch(
          tr.replaceSelection(Slice.maxOpen(doc.content)).scrollIntoView().setMeta("paste", true),
        );
      });
      return true;
    }
    return false;
  }

  async function upload(files: File[]) {
    if (!canUpload) return say({ title: t.picture.dropped, tone: "error" });
    for (const file of files.filter((f) => f.type.startsWith("image/"))) {
      const added = await uploadImage(csrfToken, file, file.name || "picture.png");
      if ("message" in added) return say({ title: added.message, tone: "error" });
      const { id, width, height, description } = added.media;
      names.learn("media", id, { state: "ok", width, height, description });
      put("picture", { media: id, alt: description });
    }
  }

  function put(type: string, attrs: Record<string, unknown>) {
    const e = editorRef.current;
    const unit = e && currentUnit(e.state);
    if (!e || !unit) return;
    const { tr } = e.state;
    insertNode(tr, unit, e.schema.nodes[type]!.create(attrs));
    e.view.dispatch(tr.scrollIntoView());
    e.view.focus();
  }

  const use = useMemo<EditorUse>(
    () => ({
      docId,
      names,
      day,
      go: (href, tab) => goRef.current(href, tab),
      link: () => setLinking(true),
      comment: (_e, unit) => out.current.onComment(unit.node.attrs.id as string),
      change: (_e, unit) => setAsked({ what: "change", unit }),
      add: (e, kind) => add(e, kind),
    }),
    // `add` only uses what never changes while the doc is open.
    [docId, names, day],
  );

  function add(e: Editor, kind: AddKind) {
    const unit = currentUnit(e.state);
    if (!unit) return;
    const { schema, selection } = e.state;
    const { tr } = e.state;
    if ((TEXT_KINDS as readonly string[]).includes(kind)) {
      // An empty line becomes the block. Below a line with words comes a new one.
      const at = selection.$head.parent.content.size === 0 ? unit.pos : addLineBelow(tr, unit);
      turnInto(tr, { pos: at, node: tr.doc.nodeAt(at)! }, kind as TextKind);
      e.view.dispatch(tr.scrollIntoView());
      e.view.focus();
      return;
    }
    switch (kind) {
      case "table": {
        const { table, tableRow, tableHeader, tableCell } = schema.nodes;
        const row = (type: typeof tableCell) =>
          tableRow!.create(null, [type!.createAndFill()!, type!.createAndFill()!]);
        insertNode(tr, unit, table!.create(null, [row(tableHeader), row(tableCell), row(tableCell)]));
        e.view.dispatch(tr.scrollIntoView());
        e.view.focus();
        break;
      }
      case "line":
        insertNode(tr, unit, schema.nodes.horizontalRule!.create());
        e.view.dispatch(tr.scrollIntoView());
        e.view.focus();
        break;
      case "mention":
        e.view.focus();
        e.view.dispatch(ask(tr, "@"));
        break;
      case "newDoc":
        void docInside(e, unit);
        break;
      case "newTable":
        void tableHere(e, unit);
        break;
      default:
        setAsked({ what: kind as "picture" | "docLink" | "post" | "ideas" | "tableView" });
    }
  }

  /** The link stands in this doc before the new one opens, so nobody has to come back for it. */
  async function docInside(e: Editor, unit: Unit) {
    const id = await newDoc({ parentId: docId, open: false });
    if (!id) return;
    names.learn("docs", id, { state: "ok", title: "" });
    const { tr } = e.state;
    insertNode(tr, currentUnit(e.state) ?? unit, e.schema.nodes.docLink!.create({ doc: id }));
    e.view.dispatch(tr);
    await sync.current?.flush();
    router.push(`/docs/${id}`);
  }

  /** A table of its own that stands in this text. */
  async function tableHere(e: Editor, unit: Unit) {
    const id = await newDoc({ parentId: docId, table: true, inText: true, open: false });
    if (!id || e.isDestroyed) return;
    const { tr } = e.state;
    insertNode(tr, currentUnit(e.state) ?? unit, e.schema.nodes.tableView!.create({ table: id }));
    nameFirst(id);
    e.view.dispatch(tr.scrollIntoView());
    e.view.focus();
  }

  /* ---------- One text with the server ---------- */

  useEffect(() => {
    if (!editor) return;
    let last: EditorState | null = null;
    // After the page was left the text goes on without a view until it is saved.
    const view = {
      get state() {
        return last ?? editor.state;
      },
      dispatch(tr: Transaction) {
        if (last) last = last.apply(tr);
        else editor.view.dispatch(tr);
      },
    };
    const base = editor.state.doc;
    const { kept, client } = start;
    if (kept) {
      const { tr } = editor.state;
      try {
        for (const step of kept.steps) tr.step(Step.fromJSON(editor.schema, step));
        editor.view.dispatch(tr);
      } catch {
        // Written by an older Studio: there is nothing to join any more.
        keepSteps(memberId, docId, client, null);
      }
    }
    const tones = new Map<string, number>();
    const now = new DocSync(
      view,
      docPort(docId, csrfToken),
      client,
      {
        onSave: (state) => {
          if (state.is === "saved") names.saved();
          if (!last) out.current.onSave(state);
        },
        onNews: ({ steps, ...news }, askedAt) => {
          if (last) return;
          for (const { memberId: who } of news.others) if (!tones.has(who)) tones.set(who, tones.size % 4);
          // A second page of the same person says nothing that they do not know.
          const next: Caret[] = news.others
            .filter((o) => o.memberId !== memberId)
            .map((o) => ({ ...o, tone: tones.get(o.memberId)! }));
          if (
            next.length > 0 ||
            steps.length > 0 ||
            (caretsKey.getState(editor.state)?.find().length ?? 0) > 0
          )
            editor.view.dispatch(editor.state.tr.setMeta(caretsKey, next).setMeta("addToHistory", false));
          out.current.onNews(news, askedAt);
        },
        onOver: (reason) => {
          keepSteps(memberId, docId, client, null);
          if (!last) out.current.onOver(reason, editor.getJSON() as DocJson);
        },
        onKeep: (waiting) => void keepSteps(memberId, docId, client, waiting),
      },
      base,
    );
    sync.current = now;
    now.setHidden(document.visibilityState === "hidden");
    now.start();
    out.current.onEmpty(isEmptyDoc(editor.state));

    const seen = () => {
      const hidden = document.visibilityState === "hidden";
      now.setHidden(hidden);
      if (hidden && now.unsaved) now.keep();
      if (!hidden) void names.refresh();
    };
    const online = () => now.now();
    const closing = (event: BeforeUnloadEvent) => {
      if (!now.unsaved) return;
      now.keep();
      event.preventDefault();
    };
    const closed = () => {
      if (now.unsaved) now.keep();
      void docCall(`/${docId}/leave`, csrfToken, { method: "POST", body: { client }, keepalive: true });
    };
    const again = setInterval(() => {
      if (document.visibilityState === "visible") void names.refresh();
    }, NAMES_EVERY);
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("online", online);
    window.addEventListener("beforeunload", closing);
    window.addEventListener("pagehide", closed);
    return () => {
      clearInterval(again);
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("online", online);
      window.removeEventListener("beforeunload", closing);
      window.removeEventListener("pagehide", closed);
      last = editor.state;
      sync.current = null;
      if (now.unsaved) now.keep();
      void now.flush().finally(() => {
        now.stop();
        letGo(client);
        void docCall(`/${docId}/leave`, csrfToken, { method: "POST", body: { client }, keepalive: true });
      });
    };
    // The doc is opened once with what it had then. A new start comes with a new key.
  }, [editor]);

  useEffect(() => {
    if (editor && editor.isEditable === locked) editor.setEditable(!locked, false);
  }, [editor, locked]);

  useEffect(() => {
    if (editor) editor.view.dispatch(editor.state.tr.setMeta(commentsKey, comments));
  }, [editor, comments]);

  useImperativeHandle(ref, () => ({
    editor,
    names,
    flush: async () => (await sync.current?.flush()) ?? true,
    again: () => sync.current?.now(),
    focus: (at) => {
      if (at && editor)
        editor.view.dispatch(editor.state.tr.setSelection(TextSelection.atStart(editor.state.doc)));
      editor?.view.focus();
    },
    show: (blockId) => editor !== null && showBlock(editor, blockId),
  }));

  // An address can lead to one block, from a notice or a copied link.
  useEffect(() => {
    if (!editor) return;
    const go = () => void (location.hash.startsWith("#b-") && showBlock(editor, location.hash.slice(3)));
    const first = requestAnimationFrame(go);
    window.addEventListener("hashchange", go);
    return () => {
      cancelAnimationFrame(first);
      window.removeEventListener("hashchange", go);
    };
  }, [editor]);

  return (
    <EditorUseProvider value={use}>
      <div ref={frame} className="group/text relative px-4 pb-10 desktop:pl-17 desktop:pr-8">
        {/* The text keeps lines that can be read. A table in it may be as wide as the page. */}
        <div className="@container/text">
          <EditorContent editor={editor} className="max-w-[74ch]" />
        </div>
        <div ref={exit} tabIndex={-1} className="sr-only" aria-hidden="true" />
        <p id="doc-text-leave" className="sr-only">
          {t.page.leave}
        </p>
        {editor ? (
          <>
            {touch ? (
              <AskedSheet editor={editor} unit={menuFor} onClose={() => setMenuFor(null)} />
            ) : (
              <BlockHandle editor={editor} frame={frame} asked={menuFor} onAsked={() => setMenuFor(null)} />
            )}
            <AskingList editor={editor} keys={keys} />
            <MarksBar editor={editor} linking={linking} onLinking={setLinking} />
            <PhoneBar editor={editor} />
            <PictureDialog
              open={asked?.what === "picture"}
              onClose={() => setAsked(null)}
              onChoose={(m, alt) => {
                names.learn("media", m.id, {
                  state: "ok",
                  width: m.width,
                  height: m.height,
                  description: m.description,
                });
                put("picture", { media: m.id, alt });
              }}
            />
            <PickDialog
              what={asked?.what === "docLink" || asked?.what === "post" ? asked.what : null}
              docId={docId}
              onClose={() => setAsked(null)}
              onDoc={(doc) => {
                names.learn("docs", doc.id, { state: "ok", title: doc.title });
                put("docLink", { doc: doc.id });
              }}
              onPost={(kind, id) => put("postLink", { kind, post: id })}
            />
            <PickTable
              open={asked?.what === "tableView"}
              title={tablesText.pickTitle}
              onClose={() => setAsked(null)}
              onChoose={(table) => put("tableView", { table })}
            />
            <IdeasDialog
              open={
                asked?.what === "ideas" ||
                (asked?.what === "change" && asked.unit.node.type.name === "ideaList")
              }
              given={asked?.what === "change" ? asked.unit.node.attrs : null}
              onClose={() => setAsked(null)}
              onChoose={(filter) =>
                asked?.what === "change" ? setAttrs(editor, asked.unit, filter) : put("ideaList", filter)
              }
            />
            <PictureWords
              alt={
                asked?.what === "change" && asked.unit.node.type.name === "picture"
                  ? String(asked.unit.node.attrs.alt)
                  : null
              }
              onClose={() => setAsked(null)}
              onSave={(alt) => asked?.what === "change" && setAttrs(editor, asked.unit, { alt })}
            />
          </>
        ) : null}
      </div>
    </EditorUseProvider>
  );
});

function AskedSheet({ editor, unit, onClose }: { editor: Editor; unit: Unit | null; onClose: () => void }) {
  const menu = useBlockMenu();
  return (
    <BlockSheet
      editor={editor}
      title={t.block.menu}
      groups={unit ? menu(editor, unit) : null}
      onClose={onClose}
    />
  );
}

/** Scrolls to a block and marks it for a moment. The mark goes by itself, so it never stands in the way. */
function showBlock(editor: Editor, id: string): boolean {
  const unit = isBlockId(id) ? unitById(editor, id) : null;
  if (!unit) return false;
  openAround(editor.view, unit.pos);
  const dom = document.getElementById(`b-${id}`);
  dom?.scrollIntoView({ block: "center" });
  dom?.setAttribute("data-shown", "");
  setTimeout(() => dom?.removeAttribute("data-shown"), 2_500);
  return true;
}

/** Found by its number, because others may have written above it meanwhile. */
function setAttrs(editor: Editor, unit: Unit, attrs: Record<string, unknown>) {
  const now = unitById(editor, unit.node.attrs.id as string);
  if (!now) return;
  const { tr } = editor.state;
  for (const [name, value] of Object.entries(attrs)) tr.setNodeAttribute(now.pos, name, value);
  editor.view.dispatch(tr);
  editor.view.focus();
}

const isEmptyDoc = ({ doc }: EditorState) =>
  doc.childCount === 1 && doc.firstChild!.type.name === "paragraph" && doc.firstChild!.content.size === 0;
