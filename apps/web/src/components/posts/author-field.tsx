"use client";

import { Field, selectClass } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useEditorWords } from "./editor-words";

export type AuthorChoice = {
  /** The member; null for a post that came from GitHub or whose author has no account here. */
  id: string | null;
  name: string;
  /** Who it can be given to. Empty when the member may not change it. */
  choices: { id: string; name: string }[];
};

type Props = { postId: string; csrfToken: string; author: AuthorChoice };

/** Whose post it is. A choice is stored at once: it is not part of the text that is saved or published. */
export function AuthorField({ postId, csrfToken, author }: Props) {
  const t = useEditorWords();
  const router = useRouter();
  const [chosen, setChosen] = useState({ id: author.id, name: author.name });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const name = chosen.name || t.authorUnknown;

  if (author.choices.length === 0)
    return (
      <dl className="grid gap-1" data-testid="post-author-fixed">
        <dt className="text-sm">{t.authorLabel}</dt>
        <dd className="font-medium [overflow-wrap:anywhere]">{name}</dd>
      </dl>
    );

  async function give(memberId: string) {
    const next = author.choices.find((c) => c.id === memberId);
    if (!next) return;
    const before = chosen;
    setChosen(next);
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(`/api/posts/${postId}/author`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ memberId }),
      });
      if (res.ok) {
        setNote({ ok: true, text: t.authorChanged(next.name) });
        router.refresh();
      } else {
        const data = (await res.json()) as { message?: string };
        setChosen(before);
        setNote({ ok: false, text: data.message ?? t.authorFailed });
      }
    } catch {
      setChosen(before);
      setNote({ ok: false, text: t.authorFailed });
    }
    setBusy(false);
  }

  const listed = author.choices.some((c) => c.id === chosen.id);
  return (
    <div className="grid gap-1">
      <Field id="post-author" label={t.authorLabel}>
        <select
          className={selectClass}
          value={listed ? (chosen.id ?? "") : ""}
          disabled={busy}
          onChange={(e) => void give(e.target.value)}
        >
          {/* The author of now may be somebody who can no longer be chosen. */}
          {listed ? null : <option value="">{name}</option>}
          {author.choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      {note ? (
        <p role={note.ok ? "status" : "alert"} className={`text-sm ${note.ok ? "text-ok" : "text-crit"}`}>
          {note.text}
        </p>
      ) : null}
    </div>
  );
}
