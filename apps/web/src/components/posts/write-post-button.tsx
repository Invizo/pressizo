"use client";

import { Button } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { blogText as t } from "../../lib/blog-text";

type Props = {
  csrfToken: string;
  /** The app the post starts in. The editor's settings can change it. */
  app: string;
  /** A day chosen on the calendar; the post gets that date. */
  day?: string;
  label?: string;
};

/** Opens the editor on an empty post. */
export function WritePostButton({ csrfToken, app, day, label = t.write }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function open() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ app, date: day }),
      });
      const data = (await res.json()) as { id?: string; message?: string };
      if (res.status === 201 && data.id) {
        router.push(`/posts/${data.id}`);
        return;
      }
      setError(data.message ?? t.writeFailed);
    } catch {
      setError(t.writeOffline);
    }
    setBusy(false);
  }

  return (
    <div className="grid justify-items-start gap-1">
      <Button type="button" variant="primary" disabled={busy} onClick={() => void open()}>
        {busy ? t.writing : label}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      ) : null}
    </div>
  );
}
