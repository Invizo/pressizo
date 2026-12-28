"use client";

import { Button, CheckIcon, Dialog, DialogClose, DialogContent, Input } from "@studio/ui";
import { formatInZone } from "@studio/core/blog/time";
import type { ShareAnswer } from "@studio/networks/publishing/share";
import { useId, useRef, useState } from "react";
import { composeText as t } from "../../lib/compose-text";

const DAYS = [7, 30, 90];
type Answer = { message?: string; url?: string; openUntil?: string };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  csrfToken: string;
  /** The stored post. Compose stores what is still open first; null when it could not. */
  post: () => Promise<string | null>;
  /** When the page that is open now ends. */
  openUntil: string | null;
  timeZone: string;
  /** People outside can open this Studio's address. */
  publicAddress: boolean;
};

/** Makes, copies and ends the page that shows a post to somebody without an account. */
export function ShareDialog({ open, onOpenChange, openUntil, ...rest }: Props) {
  const [until, setUntil] = useState(openUntil);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? <ShareForm {...rest} until={until} setUntil={setUntil} /> : null}
    </Dialog>
  );
}

function ShareForm({
  csrfToken,
  post,
  timeZone,
  publicAddress,
  until,
  setUntil,
}: Omit<Props, "open" | "onOpenChange" | "openUntil"> & {
  until: string | null;
  setUntil: (until: string | null) => void;
}) {
  const uid = useId();
  const [days, setDays] = useState(30);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const field = useRef<HTMLInputElement>(null);

  async function call(method: "POST" | "DELETE"): Promise<Answer | null> {
    setBusy(true);
    setSaid(null);
    try {
      const id = await post();
      if (!id) {
        setSaid({ ok: false, text: t.failed });
        return null;
      }
      const res = await fetch(`/api/social/posts/${id}/share`, {
        method,
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(method === "POST" ? { days } : {}),
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as Answer;
      if (res.ok) return data;
      setSaid({ ok: false, text: data.message ?? t.failed });
    } catch {
      setSaid({ ok: false, text: t.noNetwork });
    } finally {
      setBusy(false);
    }
    return null;
  }

  async function make() {
    const made = await call("POST");
    if (!made?.url) return;
    setUrl(made.url);
    setUntil(made.openUntil ?? null);
    requestAnimationFrame(() => field.current?.select());
  }
  async function end() {
    if (!(await call("DELETE"))) return;
    setUrl(null);
    setUntil(null);
    setSaid({ ok: true, text: t.share.ended });
  }
  async function copy() {
    field.current?.select();
    try {
      await navigator.clipboard.writeText(url!);
      setSaid({ ok: true, text: t.share.copied });
    } catch {
      setSaid({ ok: false, text: t.share.copyFailed });
    }
  }

  return (
    <DialogContent
      size="wide"
      title={t.share.title}
      description={t.share.body}
      footer={
        <>
          <DialogClose asChild>
            <Button>{t.share.close}</Button>
          </DialogClose>
          {url ? (
            <Button variant="primary" onClick={() => void copy()}>
              {t.share.copy}
            </Button>
          ) : (
            <Button variant="primary" disabled={busy} onClick={() => void make()}>
              {busy ? t.share.making : until ? t.share.makeNew : t.share.make}
            </Button>
          )}
        </>
      }
    >
      {url ? (
        <div className="grid gap-1">
          <label htmlFor={`${uid}-url`}>{t.share.url}</label>
          <Input
            id={`${uid}-url`}
            ref={field}
            readOnly
            value={url}
            aria-describedby={`${uid}-once`}
            onFocus={(e) => e.currentTarget.select()}
          />
          <p id={`${uid}-once`} className="text-xs text-text-2">
            {t.share.once}
          </p>
        </div>
      ) : (
        <fieldset className="grid gap-1.5">
          <legend className="mb-1.5">{t.share.days}</legend>
          <div className="flex flex-wrap gap-1.5">
            {DAYS.map((n) => (
              <label
                key={n}
                className="inline-flex min-h-8 cursor-pointer items-center gap-2 rounded-md border border-border px-3 hover:bg-hover has-[:checked]:border-primary has-[:checked]:bg-nav-on touch:min-h-tap"
              >
                <input
                  type="radio"
                  name={`${uid}-days`}
                  className="size-4"
                  checked={days === n}
                  onChange={() => setDays(n)}
                />
                {t.share.day(n)}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {until ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p>
            {t.share.openUntil(formatInZone(new Date(until), timeZone))} {url ? null : t.share.replaces}
          </p>
          <Button disabled={busy} onClick={() => void end()}>
            {t.share.end}
          </Button>
        </div>
      ) : null}
      <p className="text-text-2">{t.share.always}</p>
      {publicAddress ? null : (
        <p className="rounded-md bg-warn-bg px-3 py-2 text-warn">{t.share.notPublic}</p>
      )}
      <p role={said && !said.ok ? "alert" : "status"} className={said && !said.ok ? "text-crit" : "text-ok"}>
        {said?.text}
      </p>
    </DialogContent>
  );
}

/** What clients said about a post, newest first. */
export function ClientAnswers({ answers, timeZone }: { answers: ShareAnswer[]; timeZone: string }) {
  if (answers.length === 0) return null;
  return (
    <section aria-label={t.share.answers} className="grid gap-2" data-testid="client-answers">
      <h3 className="text-sm font-strong">{t.share.answers}</h3>
      <ul className="grid gap-2">
        {answers.map((a) => (
          <li key={a.id} className="flex gap-2 text-sm">
            <span aria-hidden="true" className="mt-0.5 w-4 flex-none text-ok">
              {a.good ? <CheckIcon size={16} /> : null}
            </span>
            <div className="min-w-0">
              <p>
                <span className="font-medium">{a.good ? t.share.good(a.name) : t.share.change(a.name)}</span>{" "}
                <span className="text-xs text-text-2">{formatInZone(new Date(a.createdAt), timeZone)}</span>
              </p>
              {a.note ? <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{a.note}</p> : null}
              {a.current ? null : <p className="text-xs text-text-2">{t.share.older}</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Makes a copy of a post and opens it in Compose. */
export async function duplicatePost(csrfToken: string, id: string): Promise<string | null> {
  try {
    const res = await fetch(`/api/social/posts/${id}/duplicate`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
      body: "{}",
      credentials: "same-origin",
    });
    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      missing?: { accounts: string[]; files: number };
    };
    if (!res.ok || !data.id) return data.message ?? t.failed;
    const lost = [data.missing?.accounts.length ?? 0, data.missing?.files ?? 0];
    window.location.assign(
      `/compose?post=${data.id}${lost.some((n) => n > 0) ? `&without=${lost.join("-")}` : ""}`,
    );
    return null;
  } catch {
    return t.noNetwork;
  }
}
