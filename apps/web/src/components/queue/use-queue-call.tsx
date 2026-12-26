"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { queueText as t } from "../../lib/queue-text";

export type Notice = { tone: "ok" | "error"; text: string } | null;

export type Call = (
  key: string,
  method: "POST" | "PATCH" | "DELETE",
  path: string,
  body: unknown,
  done: string,
) => Promise<boolean>;

/** One request, one message. A failure shows the Studio's own reason and changes nothing on the page. */
export function useQueueCall(csrfToken: string): { busy: string | null; notice: Notice; call: Call } {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const call: Call = async (key, method, path, body, done) => {
    setBusy(key);
    setNotice(null);
    try {
      const res = await fetch(path, {
        method,
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(body),
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        setNotice({ tone: "error", text: data.message ?? t.failed });
        return false;
      }
      setNotice({ tone: "ok", text: done });
      router.refresh();
      return true;
    } catch {
      setNotice({ tone: "error", text: t.noNetwork });
      return false;
    } finally {
      setBusy(null);
    }
  };

  return { busy, notice, call };
}

/** The result of the last request. Always in the page, so a screen reader hears the change. */
export function QueueNotice({ notice, testId }: { notice: Notice; testId: string }) {
  return (
    <p
      role={notice?.tone === "error" ? "alert" : "status"}
      aria-live="polite"
      data-testid={testId}
      className={
        notice
          ? `rounded-md px-3 py-2 text-sm font-medium ${notice.tone === "error" ? "bg-crit-bg text-crit" : "bg-ok-bg text-ok"}`
          : "sr-only"
      }
    >
      {notice?.text ?? ""}
    </p>
  );
}
