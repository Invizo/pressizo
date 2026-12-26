"use client";

import { Button } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";

type Item = { id: string; title: string; appName: string; deletedLabel: string };

/** Posts that were deleted: each can be brought back, which commits its last version again. */
export function DeletedPosts({ items, csrfToken }: { items: Item[]; csrfToken: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  async function restore(id: string) {
    setBusy(id);
    setNote(null);
    try {
      const res = await fetch(`/api/posts/${id}/undelete`, {
        method: "POST",
        headers: { "x-csrf-token": csrfToken },
      });
      const data = (await res.json()) as { message?: string };
      if (res.ok) {
        setNote({ tone: "ok", text: data.message ?? "Restored." });
        router.refresh();
      } else {
        setNote({ tone: "error", text: data.message ?? "The post could not be restored." });
      }
    } catch {
      setNote({ tone: "error", text: "The Studio could not be reached. Nothing was changed." });
    }
    setBusy(null);
  }

  return (
    <section aria-labelledby="deleted-title" className="grid gap-3" data-testid="deleted-posts">
      <h2 id="deleted-title" className="text-md font-strong">
        Deleted posts
      </h2>
      <ul className="grid gap-2">
        {items.map((i) => (
          <li
            key={i.id}
            className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-surface p-3"
          >
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="font-medium">{i.title}</span>{" "}
              <span className="text-sm text-text-2">
                {i.appName}, deleted {i.deletedLabel}
              </span>
            </span>
            <Button type="button" disabled={busy !== null} onClick={() => void restore(i.id)}>
              {busy === i.id ? "Restoring..." : "Restore post"}
            </Button>
          </li>
        ))}
      </ul>
      {note ? (
        <p
          role={note.tone === "error" ? "alert" : "status"}
          className={note.tone === "error" ? "text-crit" : "text-ok"}
        >
          {note.text}
        </p>
      ) : null}
    </section>
  );
}
