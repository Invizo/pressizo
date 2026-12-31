"use client";

import { SCOPE_TEXT, type ToolScope } from "@studio/core/tools/scopes";
import { Badge, Button, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toolsText as t } from "../../lib/tools-text";
import { send } from "./api";
import { CopyText } from "./copy-text";
import { EndAccess } from "./end-access";
import { CreateToken, TokenOnce, type AppOption, type NewToken } from "./tokens";

/** One connected app or access token, with its dates already written in the workspace time zone. */
export type ToolRowView = {
  id: string;
  kind: "app" | "token";
  name: string;
  scopes: ToolScope[];
  /** What tells two rows with the same name apart: the app's site, or the token's last characters. */
  origin: string | null;
  /** When it was connected, or until when it works. */
  dates: string;
  lastUsed: string;
  /** Set for a token that is limited to some apps. */
  limit: string | null;
  /** A token past its end date. It does nothing any more and can only be removed. */
  ended: boolean;
  /** Whose it is; null for the member's own. */
  member: string | null;
  /** False for an Owner's, unless the reader is an Owner too. */
  mayEnd: boolean;
};

function ToolRows({
  rows,
  label,
  csrfToken,
  onEnded,
}: {
  rows: readonly ToolRowView[];
  label: string;
  csrfToken: string;
  /** The row and its button are about to go: keyboard focus needs another place. */
  onEnded: (row: ToolRowView) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function end(row: ToolRowView): Promise<boolean> {
    setBusy(row.id);
    const path = row.kind === "app" ? `/api/tools/apps/${row.id}` : `/api/tools/tokens/${row.id}`;
    const result = await send("DELETE", path, csrfToken);
    setBusy(null);
    if (!result.ok) {
      toast.show({ title: result.message, tone: "error" });
      return false;
    }
    toast.show({ title: row.ended ? t.removedToast(row.name) : t.endedToast(row.name), tone: "success" });
    router.refresh();
    return true;
  }

  return (
    <ul aria-label={label} className="m-0 grid list-none gap-0 divide-y divide-border p-0">
      {rows.map((row) => (
        <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
          <div className="grid min-w-0 flex-1 basis-64 gap-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium [overflow-wrap:anywhere]">{row.name}</span>
              {row.ended ? <Badge tone="warn">{t.ended}</Badge> : null}
              {row.scopes.map((scope) => (
                <Badge key={scope} tone={scope === "publish" ? "info" : "neutral"}>
                  {SCOPE_TEXT[scope].label}
                </Badge>
              ))}
            </p>
            <p className="text-xs text-text-2 [overflow-wrap:anywhere]">
              {[
                row.member,
                row.member ? (row.kind === "app" ? t.kindApp : t.kindToken) : null,
                row.origin,
                row.limit,
                row.dates,
                row.lastUsed,
              ]
                .filter(Boolean)
                .join("\u00a0· ")}
            </p>
          </div>
          {!row.mayEnd ? (
            <p className="text-xs text-text-2">{t.ownersEnd}</p>
          ) : row.ended ? (
            <Button
              onClick={async () => {
                if (await end(row)) onEnded(row);
              }}
              disabled={busy !== null}
              aria-label={t.removeLabel(row.name, row.member)}
            >
              {t.remove}
            </Button>
          ) : (
            <EndAccess
              words={{
                button: t.end,
                label: t.endLabel(row.name, row.member),
                title: t.endTitle(row.name),
                body: row.kind === "app" ? t.endAppBody : t.endTokenBody,
                confirm: t.end,
                busy: t.ending,
              }}
              disabled={busy !== null}
              onEnd={() => end(row)}
              onEnded={() => onEnded(row)}
            />
          )}
        </li>
      ))}
    </ul>
  );
}

const card = "grid gap-4 rounded-lg bg-surface p-4 shadow-card";

/** For scripts: the address of the API, the member's own access tokens, and a new token until it is copied. */
export function Scripts({
  rows,
  mayConnect,
  csrfToken,
  apps,
  timeZone,
  readOnly,
  publishing,
  apiAddress,
}: {
  /** The member's own tokens. */
  rows: readonly ToolRowView[];
  mayConnect: boolean;
  csrfToken: string;
  apps: readonly AppOption[];
  timeZone: string;
  readOnly: boolean;
  publishing: boolean;
  apiAddress: string;
}) {
  const [made, setMade] = useState<NewToken | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const toHeading = () => heading.current?.focus();
  /** A token that was just made and ended again is of no use to copy. */
  const onEnded = (row: ToolRowView) => {
    if (row.id === made?.id) setMade(null);
    toHeading();
  };
  return (
    <section aria-labelledby="own-tools" className={card}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="grid min-w-0 flex-1 basis-64 gap-1">
          <h2 ref={heading} tabIndex={-1} id="own-tools" className="text-md font-strong outline-none">
            {t.scriptsHeading}
          </h2>
          <p className="max-w-[70ch] text-text-2">{mayConnect ? t.scriptsBody : t.paused}</p>
        </div>
        {mayConnect ? (
          <CreateToken
            csrfToken={csrfToken}
            apps={apps}
            timeZone={timeZone}
            readOnly={readOnly}
            publishing={publishing}
            onCreated={setMade}
          />
        ) : null}
      </div>
      <p role="status" className="sr-only">
        {made ? `${t.onceHeading(made.name)}. ${t.onceBody}` : ""}
      </p>
      {made ? (
        <TokenOnce
          made={made}
          onDone={() => {
            setMade(null);
            toHeading();
          }}
        />
      ) : null}
      {rows.length > 0 ? (
        <ToolRows rows={rows} label={t.tokensHeading} csrfToken={csrfToken} onEnded={onEnded} />
      ) : null}
      {mayConnect ? (
        <div className="grid gap-2 border-t border-border pt-4">
          <CopyText label={t.baseLabel} value={apiAddress} />
          <a
            href="/api/v1/openapi.json"
            className="inline-flex w-fit items-center font-medium text-link touch:min-h-tap"
          >
            {t.description}
          </a>
        </div>
      ) : null}
    </section>
  );
}

/** The member's own apps that were connected at the address without a code. */
export function OlderApps({ rows, csrfToken }: { rows: readonly ToolRowView[]; csrfToken: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <section aria-labelledby="older-apps" className={card}>
      <div className="grid gap-1">
        <h2 ref={heading} tabIndex={-1} id="older-apps" className="text-md font-strong outline-none">
          {t.olderHeading}
        </h2>
        <p className="max-w-[70ch] text-text-2">{t.olderIntro}</p>
      </div>
      <ToolRows
        rows={rows}
        label={t.olderHeading}
        csrfToken={csrfToken}
        onEnded={() => heading.current?.focus()}
      />
    </section>
  );
}

/** For whoever manages connections: what the other members have, access tokens or apps connected without a code. */
export function OthersTools({
  heading: title,
  rows,
  csrfToken,
}: {
  heading: string;
  rows: readonly ToolRowView[];
  csrfToken: string;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <section aria-labelledby="others-tools" className={card}>
      <div className="grid gap-1">
        <h2 ref={heading} tabIndex={-1} id="others-tools" className="text-md font-strong outline-none">
          {title}
        </h2>
        <p className="max-w-[70ch] text-text-2">{t.othersIntro}</p>
      </div>
      <ToolRows rows={rows} label={title} csrfToken={csrfToken} onEnded={() => heading.current?.focus()} />
    </section>
  );
}
