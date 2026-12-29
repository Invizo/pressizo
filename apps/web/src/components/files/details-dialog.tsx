"use client";

import { formatBytes } from "@studio/core/media/messages";
import type { MediaView } from "@studio/core/media/http";
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  Field,
  LoadingState,
  ErrorState,
  Textarea,
  useToast,
  selectClass,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { filesText as t } from "../../lib/files-text";

type UsageItem = {
  kind: "post" | "social" | "doc" | "task";
  id: string;
  label: string;
  status: string;
  href: string;
};
type Detail = {
  media: MediaView;
  usage: UsageItem[];
  /** More places that use the file, which the member may not open. */
  usedElsewhere: number;
  /** false for a shared file that somebody else added, when the member is limited to some apps. */
  changeable: boolean;
  deletable: boolean;
  blockedBy: UsageItem[];
};
type Sizes = {
  before: { sizeBytes: number; width: number | null; height: number | null };
  after: { sizeBytes: number; width: number | null; height: number | null };
};

const BLOG_MAX = 1024 * 1024;
const dims = (m: { width: number | null; height: number | null }) =>
  m.width && m.height ? `${m.width} by ${m.height}` : "size unknown";

async function call(path: string, csrf: string, method: string, body?: unknown) {
  const res = await fetch(path, {
    method,
    headers: { "content-type": "application/json", "x-csrf-token": csrf },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { message?: string };
  return { ok: res.ok, status: res.status, data };
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-1">
      <dt>{label}:</dt>
      <dd className="m-0 font-medium text-text [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

type Props = { id: string | null; onClose: () => void; csrfToken: string; canUpload: boolean };

/** One file: preview, facts, description, where it is used, the blog size offer and deletion. */
export function DetailsDialog({ id, onClose, csrfToken, canUpload }: Props) {
  return (
    <Dialog open={id !== null} onOpenChange={(open) => !open && onClose()}>
      {id ? (
        <DetailsBody key={id} id={id} onClose={onClose} csrfToken={csrfToken} canUpload={canUpload} />
      ) : null}
    </Dialog>
  );
}

function DetailsBody({
  id,
  onClose,
  csrfToken,
  canUpload,
}: {
  id: string;
  onClose: () => void;
  csrfToken: string;
  canUpload: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState<null | "describe" | "preview" | "copy" | "delete">(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [crop, setCrop] = useState<"cover" | "fit">("cover");
  const [position, setPosition] = useState("centre");
  const [sizes, setSizes] = useState<Sizes | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const res = await call(`/api/media/${id}`, csrfToken, "GET").catch(() => null);
    if (!res || !res.ok) {
      setError(typeof res?.data.message === "string" ? res.data.message : t.detailsFailed);
      return;
    }
    const d = res.data as unknown as Detail;
    setDetail(d);
    setDescription(d.media.description);
  }, [id, csrfToken]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <DialogContent title={t.detailsTitle}>
        <ErrorState what={t.loadingDetails} reason={error} onRetry={() => void load()} />
      </DialogContent>
    );
  }
  if (!detail) {
    return (
      <DialogContent title={t.detailsTitle}>
        <LoadingState what={t.loadingDetails} rows={2} />
      </DialogContent>
    );
  }
  const m = detail.media;
  const uses = (kind: UsageItem["kind"]) => detail.usage.filter((u) => u.kind === kind).length;
  const overBlog = m.kind === "image" && m.mimeType !== "image/svg+xml" && m.sizeBytes > BLOG_MAX;

  async function saveDescription() {
    setBusy("describe");
    const res = await call(`/api/media/${id}`, csrfToken, "PATCH", { description });
    setBusy(null);
    if (!res.ok) return setNotice(typeof res.data.message === "string" ? res.data.message : t.failed2);
    setNotice(null);
    toast.show({ title: t.saved, tone: "success" });
    await load();
    router.refresh();
  }

  async function copy(preview: boolean) {
    setBusy(preview ? "preview" : "copy");
    setNotice(null);
    const res = await call(`/api/media/${id}/blog-copy`, csrfToken, "POST", { crop, position, preview });
    setBusy(null);
    if (!res.ok) return setNotice(typeof res.data.message === "string" ? res.data.message : t.failed2);
    setSizes({ before: (res.data as unknown as Sizes).before, after: (res.data as unknown as Sizes).after });
    if (!preview) {
      toast.show({ title: t.copySaved, tone: "success" });
      router.refresh();
    }
  }

  async function remove() {
    setBusy("delete");
    const res = await call(`/api/media/${id}`, csrfToken, "DELETE");
    setBusy(null);
    if (!res.ok) {
      setRefusal(typeof res.data.message === "string" ? res.data.message : t.failed2);
      setConfirming(false);
      return;
    }
    toast.show({ title: t.deleted, tone: "success" });
    router.refresh();
    onClose();
  }

  const names = detail.blockedBy.map((b) => `"${b.label}"`).join(" and ");
  const canChange = canUpload && detail.changeable;
  const canDescribe = canChange || (canUpload && !m.description.trim());

  return (
    <DialogContent
      title={m.fileName}
      footer={
        <>
          {canChange && !confirming ? (
            <Button
              variant="critical"
              onClick={() => {
                setRefusal(null);
                setConfirming(true);
              }}
            >
              {t.delete}
            </Button>
          ) : null}
          <DialogClose asChild>
            <Button>{t.close}</Button>
          </DialogClose>
        </>
      }
    >
      <div className="grid place-items-center overflow-hidden rounded-md bg-surface-2">
        {m.kind === "video" ? (
          <video
            src={m.fileUrl}
            controls
            preload="metadata"
            className="max-h-64 w-full"
            aria-label={`Preview of ${m.fileName}`}
          />
        ) : (
          <img
            src={m.fileUrl}
            alt={m.description || m.fileName}
            width={m.width ?? 400}
            height={m.height ?? 300}
            className="max-h-64 w-auto max-w-full object-contain"
          />
        )}
      </div>
      <dl className="grid gap-0.5 text-xs text-text-2">
        <Fact label="Type">{m.mimeType}</Fact>
        <Fact label="Size">{formatBytes(m.sizeBytes)}</Fact>
        <Fact label="Dimensions">{dims(m)}</Fact>
        {m.durationSeconds !== null ? <Fact label="Length">{m.durationSeconds} seconds</Fact> : null}
        <Fact label="Belongs to">{m.app ?? t.sharedFiles}</Fact>
      </dl>

      {canDescribe ? (
        <div className="grid gap-2">
          <Field
            id="file-description"
            label={t.descriptionLabel}
            help="Read aloud by screen readers when the image is in a post."
          >
            <Textarea value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <div>
            <Button
              onClick={() => void saveDescription()}
              disabled={busy !== null || description === m.description}
            >
              {busy === "describe" ? t.saving : t.saveDescription}
            </Button>
          </div>
        </div>
      ) : m.description ? (
        <p className="text-sm">{m.description}</p>
      ) : null}
      {canUpload && !detail.changeable ? <p className="text-xs text-text-2">{t.notYours}</p> : null}
      {notice ? (
        <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-xs font-medium text-crit">
          {notice}
        </p>
      ) : null}

      <section className="grid gap-1" aria-labelledby="used-heading">
        <h3 id="used-heading" className="text-sm font-strong">
          {t.usedInHeading}
        </h3>
        {detail.usage.length === 0 && detail.usedElsewhere === 0 ? (
          <p className="text-sm text-text-2">{t.notUsedBody}</p>
        ) : null}
        {detail.usage.length > 0 ? (
          <ul className="grid gap-1" data-testid="used-in">
            {detail.usage.map((u) => (
              <li key={`${u.kind}-${u.id}`} className="flex flex-wrap items-center gap-2 text-sm">
                <a
                  href={u.href}
                  className="min-h-7 touch:min-h-tap text-link underline [overflow-wrap:anywhere]"
                >
                  {u.label}
                </a>
                <Badge>
                  {u.kind === "doc" || u.kind === "task"
                    ? t.inKind[u.kind]
                    : u.kind === "post"
                      ? `Blog post, ${u.status.replace("_", " ")}`
                      : `Social post, ${u.status.replace("_", " ")}`}
                </Badge>
              </li>
            ))}
          </ul>
        ) : null}
        {detail.usedElsewhere > 0 ? (
          <p className="text-sm text-text-2">{t.usedElsewhere(detail.usedElsewhere)}</p>
        ) : null}
        {detail.blockedBy.length > 0 ? <p className="text-sm font-medium">{t.blockedNote(names)}</p> : null}
      </section>

      {m.kind === "image" ? (
        <section className="grid gap-2" aria-labelledby="blog-heading">
          <h3 id="blog-heading" className="text-sm font-strong">
            {t.blogHeading}
          </h3>
          {overBlog ? (
            <>
              <p className="text-sm text-text-2">
                This image is {formatBytes(m.sizeBytes)}. Blog images must be 1 MB or less.
              </p>
              {canUpload ? (
                <>
                  <fieldset className="grid gap-1">
                    <legend className="text-sm">{t.cropLabel}</legend>
                    <label className="flex min-h-7 touch:min-h-tap items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name="crop"
                        checked={crop === "cover"}
                        onChange={() => {
                          setCrop("cover");
                          setSizes(null);
                        }}
                      />
                      {t.cropCover}
                    </label>
                    <label className="flex min-h-7 touch:min-h-tap items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name="crop"
                        checked={crop === "fit"}
                        onChange={() => {
                          setCrop("fit");
                          setSizes(null);
                        }}
                      />
                      {t.cropFit}
                    </label>
                  </fieldset>
                  {crop === "cover" ? (
                    <Field id="crop-position" label={t.positionLabel}>
                      <select
                        className={selectClass}
                        value={position}
                        onChange={(e) => {
                          setPosition(e.target.value);
                          setSizes(null);
                        }}
                      >
                        {Object.entries(t.positions).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </Field>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={() => void copy(true)} disabled={busy !== null}>
                      {t.preview}
                    </Button>
                    <Button variant="primary" onClick={() => void copy(false)} disabled={busy !== null}>
                      {t.saveCopy}
                    </Button>
                  </div>
                  {sizes ? (
                    <dl className="grid gap-0.5 text-sm" data-testid="blog-sizes">
                      <Fact label={t.sizeBefore}>
                        {formatBytes(sizes.before.sizeBytes)}, {dims(sizes.before)}
                      </Fact>
                      <Fact label={t.sizeAfter}>
                        {formatBytes(sizes.after.sizeBytes)}, {dims(sizes.after)}
                      </Fact>
                    </dl>
                  ) : null}
                </>
              ) : null}
            </>
          ) : m.description.trim() ? (
            <p className="text-sm text-text-2">{t.blogOk}</p>
          ) : (
            <p className="text-sm text-text-2">This image has no description. Blog images need one.</p>
          )}
        </section>
      ) : null}

      {refusal ? (
        <p
          role="alert"
          className="rounded-md bg-crit-bg px-3 py-2 text-sm font-medium text-crit"
          data-testid="delete-refused"
        >
          {t.refused}. {refusal}
        </p>
      ) : null}
      {confirming ? (
        <div className="grid gap-2 rounded-md bg-surface-2 p-3" role="group" aria-label={t.deleteTitle}>
          <p className="text-sm font-medium">{t.deleteTitle}</p>
          <p className="text-sm text-text-2">{t.deleteBody(m.fileName, uses("doc"), uses("task"))}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setConfirming(false)}>{t.cancel}</Button>
            <Button variant="critical" onClick={() => void remove()} disabled={busy === "delete"}>
              {t.deleteConfirm}
            </Button>
          </div>
        </div>
      ) : null}
    </DialogContent>
  );
}
