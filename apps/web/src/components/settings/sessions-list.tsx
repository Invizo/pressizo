"use client";

import { Badge, Button, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { settingsText } from "../../lib/settings-text";

export type SessionRowView = {
  id: string;
  device: string;
  ip: string | null;
  signedIn: string;
  lastUsed: string;
  current: boolean;
};

async function call(
  path: string,
  csrfToken: string,
  body?: unknown,
): Promise<{ ok: boolean; revoked?: number }> {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
      body: JSON.stringify(body ?? {}),
      credentials: "same-origin",
    });
    if (!res.ok) return { ok: false };
    return { ok: true, ...((await res.json().catch(() => ({}))) as { revoked?: number }) };
  } catch {
    return { ok: false };
  }
}

export function SessionsList({
  sessions,
  csrfToken,
  readOnly,
}: {
  sessions: SessionRowView[];
  csrfToken: string;
  /** In a role preview, where nothing can be changed. */
  readOnly: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const others = sessions.filter((s) => !s.current);

  async function revoke(row: SessionRowView) {
    setBusy(row.id);
    const result = await call("/api/account/sessions/revoke", csrfToken, { sessionId: row.id });
    setBusy(null);
    if (!result.ok) {
      toast.show({ title: settingsText.failed, tone: "error" });
      return;
    }
    if (row.current) {
      window.location.assign("/sign-in");
      return;
    }
    toast.show({ title: settingsText.signedOutOne, tone: "success" });
    router.refresh();
  }

  async function revokeOthers() {
    setBusy("others");
    const result = await call("/api/account/sessions/revoke-others", csrfToken);
    setBusy(null);
    if (!result.ok) {
      toast.show({ title: settingsText.failed, tone: "error" });
      return;
    }
    toast.show({ title: settingsText.signedOutOthers(result.revoked ?? 0), tone: "success" });
    router.refresh();
  }

  return (
    <section aria-labelledby="sessions" className="grid gap-3 rounded-lg bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="sessions" className="flex-1 text-md font-strong">
          {settingsText.sessionsHeading}
        </h2>
        {others.length > 0 && !readOnly ? (
          <Button onClick={revokeOthers} disabled={busy !== null}>
            {settingsText.signOutOthers}
          </Button>
        ) : null}
      </div>
      <p className="max-w-[70ch] text-text-2">{settingsText.sessionsIntro}</p>
      <ul className="grid gap-2">
        {sessions.map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-border p-3"
          >
            <div className="min-w-0 flex-1 basis-60">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {row.device}
                {row.current ? <Badge tone="info">{settingsText.thisBrowser}</Badge> : null}
              </p>
              <p className="text-xs text-text-2">
                {settingsText.address}: {row.ip ?? settingsText.addressUnknown}. {settingsText.signedIn}{" "}
                {row.signedIn}. {settingsText.lastUsed} {row.lastUsed}.
              </p>
            </div>
            {readOnly ? null : (
              <Button
                onClick={() => revoke(row)}
                disabled={busy !== null}
                aria-label={`${settingsText.signOut} ${row.device}${row.current ? ` (${settingsText.thisBrowser.toLowerCase()})` : ""}`}
              >
                {settingsText.signOut}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {others.length === 0 ? <p className="text-text-2">{settingsText.noOthers}</p> : null}
    </section>
  );
}
