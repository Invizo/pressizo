import { Badge, Button, Dialog, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { backupText as t } from "../../lib/backup-text";
import type { StorageItem } from "../../lib/backup-view";
import type { TabProps } from "./backup-panel";
import { send } from "./send";
import { StorageDialog } from "./storage-dialog";
import { useSave } from "./use-save";

const COPY = [
  { value: "keep", label: t.keep, help: t.keepHelp },
  { value: "delete", label: t.deleteAfter, help: t.deleteAfterHelp },
] as const;

export function StorageTab({ view: { settings, storages, plainAllowed }, csrfToken }: TabProps) {
  const router = useRouter();
  const toast = useToast();
  const { save, busy, errors } = useSave(csrfToken);
  /** Only what the person changed, so a storage that was just added is ticked as the server says. */
  const [picks, setPicks] = useState<Record<string, boolean>>({});
  const [copy, setCopy] = useState(settings.localCopy);
  const [open, setOpen] = useState<StorageItem | "new" | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const picked = (id: string) => picks[id] ?? settings.storageIds.includes(id);
  const storageIds = storages.map((s) => s.id).filter(picked);

  async function validate(storage: StorageItem) {
    setChecking(storage.id);
    const answer = await send(csrfToken, "POST", `storages/${storage.id}/validate`, {});
    setChecking(null);
    const now = answer.data.storage;
    toast.show(
      now?.usable
        ? { title: t.validated(storage.name), tone: "success" }
        : { title: now?.lastError ?? answer.message, tone: "error" },
    );
    router.refresh();
  }

  const dialog = (
    <Dialog open={open !== null} onOpenChange={(now) => !now && setOpen(null)}>
      {open ? (
        <StorageDialog
          key={open === "new" ? "new" : open.id}
          storage={open === "new" ? null : open}
          plainAllowed={plainAllowed}
          csrfToken={csrfToken}
          onDone={() => {
            setOpen(null);
            setPicks({});
            router.refresh();
          }}
        />
      ) : null}
    </Dialog>
  );
  if (storages.length === 0)
    return (
      <div className="grid justify-items-start gap-2">
        <h3 className="text-md font-strong">{t.noStorage}</h3>
        <p className="max-w-[70ch] text-text-2">{t.noStorageBody}</p>
        <Button variant="primary" className="mt-1" onClick={() => setOpen("new")}>
          {t.newStorage}
        </Button>
        {dialog}
      </div>
    );

  const on = settings.s3Enabled;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>{on ? t.s3On : t.s3Off}</p>
        <Button
          variant={on ? "default" : "primary"}
          disabled={busy}
          onClick={() =>
            void save(
              on ? { s3Enabled: false } : { s3Enabled: true, storageIds },
              on ? t.s3Disabled : t.s3Enabled,
            )
          }
        >
          {on ? t.disableS3Button : t.enableS3Button}
        </Button>
      </div>
      <form
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void save({ storageIds, localCopy: copy }, t.saved);
        }}
      >
        <fieldset
          className="m-0 border-0 p-0"
          aria-describedby={errors.storageIds ? "backup-storages-error" : undefined}
        >
          <legend className="mb-2 p-0 text-sm font-strong">{t.storages}</legend>
          <ul className="m-0 grid list-none gap-0 rounded-md border border-border p-0">
            {storages.map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-3 py-2 last:border-b-0"
              >
                <label className="flex min-h-8 flex-1 basis-60 cursor-pointer items-center gap-3 touch:min-h-tap">
                  <input
                    type="checkbox"
                    checked={picked(s.id)}
                    onChange={(e) => setPicks({ ...picks, [s.id]: e.target.checked })}
                    className="size-4 flex-none"
                  />
                  <span className="[overflow-wrap:anywhere]">
                    <span className="block font-medium">{s.name}</span>
                    <span className="block text-xs text-text-2">{t.at(s.bucket, s.host)}</span>
                    {s.description ? (
                      <span className="block text-xs text-text-2">{s.description}</span>
                    ) : null}
                  </span>
                </label>
                <Badge tone={s.usable ? "ok" : "crit"}>{s.usable ? t.usable : t.notUsable}</Badge>
                <div className="flex gap-2">
                  <Button
                    aria-label={t.validateLabel(s.name)}
                    disabled={checking !== null}
                    onClick={() => void validate(s)}
                  >
                    {checking === s.id ? t.connecting : t.validate}
                  </Button>
                  <Button aria-label={t.editLabel(s.name)} onClick={() => setOpen(s)}>
                    {t.edit}
                  </Button>
                </div>
                {s.usable ? null : (
                  <p className="w-full text-sm text-crit [overflow-wrap:anywhere]">
                    {s.lastError} {t.again}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {errors.storageIds ? (
            <p id="backup-storages-error" role="alert" className="mt-1 text-xs font-medium text-crit">
              {errors.storageIds}
            </p>
          ) : null}
        </fieldset>
        <fieldset className="m-0 border-0 p-0">
          <legend className="mb-1 p-0 text-sm font-strong">{t.localCopy}</legend>
          {COPY.map(({ value, label, help }) => (
            <label
              key={value}
              className="flex min-h-9 cursor-pointer items-center gap-3 py-1 touch:min-h-tap"
            >
              <input
                type="radio"
                name="backup-local-copy"
                value={value}
                checked={copy === value}
                onChange={() => setCopy(value)}
                className="size-4 flex-none"
              />
              <span>
                <span className="block">{label}</span>
                <span className="block text-xs text-text-2">{help}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={busy}>
            {t.save}
          </Button>
          <Button onClick={() => setOpen("new")}>{t.newStorage}</Button>
        </div>
      </form>
      {dialog}
    </>
  );
}
