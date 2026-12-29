"use client";

import type { DocPerson } from "@studio/core/docs/people";
import type { MentionKind } from "@studio/core/docs/schema";
import type { Found } from "@studio/core/search/search";
import { toLocalInput } from "@studio/core/blog/time";
import { cn, useToast } from "@studio/ui";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isPost } from "../../../lib/docs-api";
import { docPeopleOnce } from "../../../lib/docs-people";
import { addItems, matching, type AddKind } from "../../../lib/docs-editor/add-list";
import { daysFor } from "../../../lib/docs-editor/days";
import { dayName } from "../../../lib/docs-editor/names";
import {
  askedRange,
  askingKey,
  stopAsking,
  type Asking,
  type AskingKeys,
} from "../../../lib/docs-editor/plugins";
import { docsText as t } from "../../../lib/docs-text";
import { useDocs } from "../docs-context";
import { useEditorUse } from "./editor-use";
import { Placed, useKeyboardHeight, useTouch, type Box } from "./placed";

type Row = { key: string; label: string; hint?: string; keyHint?: string; group: string; run: () => void };

/** The list that opens with "/" or "@". The text keeps the focus, so the letters after the sign narrow it. */
export function AskingList({ editor, keys }: { editor: Editor; keys: AskingKeys }) {
  const asking = useEditorState({ editor, selector: ({ editor: e }) => askingKey.getState(e.state) ?? null });
  if (!asking) return null;
  return asking.sign === "/" ? (
    <AddList editor={editor} keys={keys} asking={asking} />
  ) : (
    <MentionList editor={editor} keys={keys} asking={asking} />
  );
}

function AddList({ editor, keys, asking }: { editor: Editor; keys: AskingKeys; asking: Asking }) {
  const { add } = useEditorUse();
  const { canFiles, canPosts, canPlan } = useDocs();
  const items = useMemo(
    () => addItems({ files: canFiles, posts: canPosts, plan: canPlan }),
    [canFiles, canPosts, canPlan],
  );
  const choose = (kind: AddKind) => {
    const { from, to } = askedRange(asking);
    editor.view.dispatch(stopAsking(editor.state.tr.delete(from, to)));
    add(editor, kind);
  };
  const rows = matching(items, asking.words).map((item) => ({
    key: item.kind,
    label: item.label,
    hint: item.hint,
    group: item.group,
    run: () => choose(item.kind),
  }));
  return (
    <List editor={editor} keys={keys} asking={asking} rows={rows} label={t.add.label} empty={t.add.empty} />
  );
}

function MentionList({ editor, keys, asking }: { editor: Editor; keys: AskingKeys; asking: Asking }) {
  const { docs, csrfToken, timeZone, now, canPosts } = useDocs();
  const { docId, names, day } = useEditorUse();
  const { show } = useToast();
  const [team, setTeam] = useState<DocPerson[]>([]);
  const [posts, setPosts] = useState<Found[]>([]);
  const typed = asking.words.trim().toLowerCase();
  const own = docs.find((d) => d.id === docId);

  useEffect(() => {
    let stale = false;
    void docPeopleOnce(csrfToken).then((list) => !stale && setTeam(list));
    return () => void (stale = true);
  }, [csrfToken]);

  useEffect(() => {
    if (!canPosts || typed.length < 2) return setPosts([]);
    let stale = false;
    const timer = setTimeout(async () => {
      const res = await fetch(`/api/search?q=${encodeURIComponent(typed)}`).catch(() => null);
      const found = res?.ok ? ((await res.json()) as { found: Found[] }).found : [];
      if (!stale) setPosts(found.filter(isPost));
    }, 200);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [typed, canPosts]);

  const put = (kind: MentionKind, id: string) => {
    const { from, to } = askedRange(asking);
    const { state, view } = editor;
    const tr = state.tr.replaceWith(from, to, [
      state.schema.nodes.mention!.create({ kind, id }),
      state.schema.text(" "),
    ]);
    view.dispatch(stopAsking(tr).scrollIntoView());
    view.focus();
  };
  const fits = (name: string) =>
    name
      .toLowerCase()
      .split(/\s+/)
      .some((w) => w.startsWith(typed)) || name.toLowerCase().includes(typed);
  const today = toLocalInput(new Date(Math.max(Date.parse(now), day.now.getTime())), timeZone).slice(0, 10);

  const rows: Row[] = [
    ...team
      .filter((p) => fits(p.name))
      .slice(0, 6)
      .map((p) => ({
        key: `person ${p.id}`,
        label: p.name,
        group: t.mention.people,
        run: () => {
          names.learn("people", p.id, { state: "ok", name: p.name });
          put("person", p.id);
          // They get no notice, and whoever writes should know before they wait for an answer.
          if (own?.privateToMe) show({ title: t.mention.noNotice(p.name) });
          else if (!p.reached) show({ title: t.mention.noDocs(p.name) });
        },
      })),
    ...daysFor(typed, today).map((d) => ({
      key: `day ${d}`,
      label: dayName(d, day),
      hint: dayName(d, { ...day, now: new Date(0) }),
      group: t.mention.days,
      run: () => put("day", d),
    })),
    ...docs
      .filter((d) => d.id !== docId && fits(d.title || t.untitled))
      .slice(0, 5)
      .map((d) => ({
        key: `doc ${d.id}`,
        label: d.title || t.untitled,
        group: t.mention.docs,
        run: () => {
          names.learn("docs", d.id, { state: "ok", title: d.title });
          put("doc", d.id);
        },
      })),
    ...posts.map((p) => ({
      key: `post ${p.id}`,
      label: p.title || t.post.untitled,
      group: t.mention.posts,
      run: () => put(p.kind as "blog" | "social", p.id),
    })),
  ];
  return (
    <List
      editor={editor}
      keys={keys}
      asking={asking}
      rows={rows}
      label={t.mention.label}
      empty={t.mention.empty}
    />
  );
}

function List({
  editor,
  keys,
  asking,
  rows,
  label,
  empty,
}: {
  editor: Editor;
  keys: AskingKeys;
  asking: Asking;
  rows: Row[];
  label: string;
  empty: string;
}) {
  const [active, setActive] = useState(0);
  const touch = useTouch();
  const keyboard = useKeyboardHeight();
  const list = useRef<HTMLDivElement>(null);
  const at = Math.min(active, rows.length - 1);
  const optionId = (n: number) => `${keys.listId}-${n}`;

  useEffect(() => setActive(0), [asking.words]);

  useEffect(() => {
    keys.onKey = (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (rows.length > 0)
          setActive((at + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
        return true;
      }
      if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey && rows[at]) {
        rows[at].run();
        return true;
      }
      return false;
    };
    return () => {
      keys.onKey = null;
    };
  });

  // The option is named on the text itself, because the text has the focus.
  useEffect(() => {
    const { dom } = editor.view;
    if (rows.length > 0) dom.setAttribute("aria-activedescendant", optionId(at));
    else dom.removeAttribute("aria-activedescendant");
    list.current?.querySelector(`#${CSS.escape(optionId(at))}`)?.scrollIntoView({ block: "nearest" });
    return () => dom.removeAttribute("aria-activedescendant");
  });

  const place = useCallback((): Box | null => {
    const { view } = editor;
    const from = Math.min(asking.from, view.state.doc.content.size);
    return view.coordsAtPos(from);
  }, [editor, asking.from]);

  const options = (
    <div
      ref={list}
      id={keys.listId}
      role="listbox"
      aria-label={label}
      className="overflow-y-auto overscroll-contain p-1"
      // A press must not take the caret out of the text, or the list would close before it is a choice.
      onMouseDown={(e) => e.preventDefault()}
    >
      {rows.map((row, n) => (
        <div key={row.key} role="presentation">
          {row.group !== rows[n - 1]?.group ? (
            <p role="presentation" className="px-2 pb-0.5 pt-1.5 text-xs font-medium text-text-2">
              {row.group}
            </p>
          ) : null}
          <div
            id={optionId(n)}
            role="option"
            aria-selected={n === at}
            onMouseMove={() => n !== at && setActive(n)}
            onClick={row.run}
            className={cn(
              "flex min-h-8 items-center justify-between gap-4 rounded-md px-2 py-1 text-sm touch:min-h-tap",
              n === at && "bg-pressed",
            )}
          >
            <span className="[overflow-wrap:anywhere]">{row.label}</span>
            {row.hint && row.hint !== row.label ? (
              <span className={cn("text-right text-xs text-text-2", n === at && "text-text")}>
                {row.hint}
              </span>
            ) : null}
          </div>
        </div>
      ))}
      {rows.length === 0 ? <p className="px-2 py-1.5 text-sm text-text-2">{empty}</p> : null}
    </div>
  );

  if (touch)
    return (
      <Placed
        at={() => ({
          left: 0,
          right: 0,
          top: window.innerHeight - keyboard - 56,
          bottom: window.innerHeight,
        })}
        prefer="above"
        className="flex w-[calc(100vw-1rem)] flex-col"
      >
        {options}
      </Placed>
    );
  return (
    <Placed at={place} className="flex w-80 flex-col">
      {options}
    </Placed>
  );
}
