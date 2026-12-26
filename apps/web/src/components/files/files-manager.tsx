"use client";

import { formatBytes } from "@studio/core/media/messages";
import type { MediaView } from "@studio/core/media/http";
import { Button, EmptyState, Field, Input, buttonClasses, selectClass } from "@studio/ui";
import { useState } from "react";
import { filesText as t } from "../../lib/files-text";
import { DetailsDialog } from "./details-dialog";
import { UploadDialog } from "./upload-dialog";

type Props = {
  csrfToken: string;
  canUpload: boolean;
  /** The apps to filter by; empty when no file belongs to one app. */
  sources: { value: string; label: string }[];
  items: MediaView[];
  total: number;
  offset: number;
  pageSize: number;
  filters: { q: string; app: string; type: string };
  view: "grid" | "list";
};

const facts = (m: MediaView): string =>
  [
    formatBytes(m.sizeBytes),
    m.width && m.height ? `${m.width} by ${m.height}` : null,
    m.durationSeconds !== null ? `${m.durationSeconds} s` : null,
  ]
    .filter(Boolean)
    .join(", ");

function href(filters: Props["filters"], view: string, offset: number): string {
  const p = new URLSearchParams();
  if (filters.q) p.set("q", filters.q);
  if (filters.app) p.set("app", filters.app);
  if (filters.type) p.set("type", filters.type);
  if (view === "list") p.set("view", "list");
  if (offset > 0) p.set("offset", String(offset));
  const s = p.toString();
  return s ? `/files?${s}` : "/files";
}

function Thumb({ m, className }: { m: MediaView; className: string }) {
  if (m.kind === "video") {
    return (
      <span className={`grid place-items-center bg-surface-2 text-xs font-medium text-text-2 ${className}`}>
        {t.videoBadge}
      </span>
    );
  }
  return (
    <img
      src={m.thumbUrl ?? m.fileUrl}
      alt=""
      width={480}
      height={360}
      loading="lazy"
      className={`bg-surface-2 object-cover ${className}`}
    />
  );
}

export function FilesManager({
  csrfToken,
  canUpload,
  sources,
  items,
  total,
  offset,
  pageSize,
  filters,
  view,
}: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const filtered = Boolean(filters.q || filters.app || filters.type);
  const to = offset + items.length;

  return (
    <div className="grid gap-4">
      <form
        method="get"
        action="/files"
        className={`grid gap-3 rounded-lg bg-surface p-4 shadow-card sm:items-end ${sources.length > 0 ? "sm:grid-cols-[2fr_1fr_1fr_auto]" : "sm:grid-cols-[2fr_1fr_auto]"}`}
      >
        {view === "list" ? <input type="hidden" name="view" value="list" /> : null}
        <Field id="files-q" label={t.searchLabel}>
          <Input
            type="search"
            name="q"
            defaultValue={filters.q}
            placeholder={t.searchPlaceholder}
            maxLength={100}
          />
        </Field>
        {sources.length > 0 ? (
          <Field id="files-app" label={t.appLabel}>
            <select name="app" className={selectClass} defaultValue={filters.app}>
              <option value="">{t.allApps}</option>
              {sources.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field id="files-type" label={t.typeLabel}>
          <select name="type" className={selectClass} defaultValue={filters.type}>
            <option value="">{t.allTypes}</option>
            <option value="image">{t.images}</option>
            <option value="video">{t.videos}</option>
          </select>
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{t.apply}</Button>
          {filtered ? (
            <a href={view === "list" ? "/files?view=list" : "/files"} className={buttonClasses("default")}>
              {t.clear}
            </a>
          ) : null}
        </div>
      </form>

      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label={t.viewLabel} className="flex gap-1">
          <a
            href={href(filters, "grid", 0)}
            aria-current={view === "grid" ? "page" : undefined}
            className={buttonClasses(view === "grid" ? "primary" : "default")}
          >
            {t.grid}
          </a>
          <a
            href={href(filters, "list", 0)}
            aria-current={view === "list" ? "page" : undefined}
            className={buttonClasses(view === "list" ? "primary" : "default")}
          >
            {t.list}
          </a>
        </nav>
        <p className="flex-1 text-xs text-text-2" aria-live="polite">
          {total > 0 ? t.showing(offset + 1, to, total) : null}
        </p>
        {canUpload ? <UploadDialog csrfToken={csrfToken} /> : null}
      </div>

      {items.length === 0 ? (
        filtered ? (
          <EmptyState
            title={t.noMatchTitle}
            description={t.noMatchBody}
            action={
              <a href="/files" className={buttonClasses("default")}>
                {t.clear}
              </a>
            }
          />
        ) : (
          <EmptyState title={t.emptyTitle} description={canUpload ? t.emptyBodyCan : t.emptyBodyCannot} />
        )
      ) : view === "grid" ? (
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4" data-testid="file-grid">
          {items.map((m) => (
            <li key={m.id} className="min-w-0 overflow-hidden rounded-lg bg-surface shadow-card">
              <button type="button" onClick={() => setOpenId(m.id)} className="grid w-full min-w-0 text-left">
                <Thumb m={m} className="aspect-4/3 w-full" />
                <span className="grid gap-0.5 p-3">
                  <span className="text-sm font-medium [overflow-wrap:anywhere]">
                    <span className="sr-only">{t.openDetails("")}</span>
                    {m.fileName}
                  </span>
                  <span className="text-xs text-text-2">{facts(m)}</span>
                  <span className="text-xs text-text-2">{m.usedIn ? t.usedIn(m.usedIn) : t.unused}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="grid rounded-lg bg-surface shadow-card" data-testid="file-list">
          {items.map((m) => (
            <li key={m.id} className="border-b border-border last:border-b-0">
              <button
                type="button"
                onClick={() => setOpenId(m.id)}
                className="grid w-full grid-cols-[56px_1fr] items-center gap-3 p-2 text-left hover:bg-hover touch:min-h-tap"
              >
                <Thumb m={m} className="aspect-4/3 w-14 rounded-sm" />
                <span className="grid min-w-0 gap-0.5">
                  <span className="text-sm font-medium [overflow-wrap:anywhere]">
                    <span className="sr-only">{t.openDetails("")}</span>
                    {m.fileName}
                  </span>
                  <span className="text-xs text-text-2">
                    {facts(m)}
                    {m.app ? `, ${m.app}` : ""}, {m.usedIn ? t.usedIn(m.usedIn) : t.unused}
                  </span>
                  {m.description ? (
                    <span className="text-xs text-text-2 [overflow-wrap:anywhere]">{m.description}</span>
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {total > pageSize ? (
        <nav aria-label="Pages of files" className="flex gap-2">
          {offset > 0 ? (
            <a
              href={href(filters, view, Math.max(0, offset - pageSize))}
              className={buttonClasses("default")}
            >
              {t.previous}
            </a>
          ) : null}
          {to < total ? (
            <a href={href(filters, view, offset + pageSize)} className={buttonClasses("default")}>
              {t.next}
            </a>
          ) : null}
        </nav>
      ) : null}

      <DetailsDialog
        id={openId}
        onClose={() => setOpenId(null)}
        csrfToken={csrfToken}
        canUpload={canUpload}
      />
    </div>
  );
}
