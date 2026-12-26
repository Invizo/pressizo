import type { Limits } from "@studio/core/backup/plan";
import { Button, Field, Input } from "@studio/ui";
import Link from "next/link";
import { useState } from "react";
import { backupText as t } from "../../lib/backup-text";
import type { TabProps } from "./backup-panel";
import { useSave } from "./use-save";

const KEYS = ["count", "days", "gigabytes"] as const;
type Draft = Record<keyof Limits, string>;
const draftOf = (limits: Limits) =>
  Object.fromEntries(KEYS.map((key) => [key, String(limits[key])])) as Draft;

export function RetentionTab({ view: { settings }, csrfToken }: TabProps) {
  const { save, busy, errors } = useSave(csrfToken);
  const [local, setLocal] = useState(draftOf(settings.local));
  const [s3, setS3] = useState(draftOf(settings.s3));
  const group = (place: "local" | "s3", legend: string, draft: Draft, change: (d: Draft) => void) => (
    <fieldset className="m-0 border-0 p-0">
      <legend className="mb-2 p-0 text-sm font-strong">{legend}</legend>
      <div className="grid gap-4 @2xl:grid-cols-3">
        {KEYS.map((key) => (
          <Field
            key={key}
            id={`backup-${place}-${key}`}
            label={t.limits[key]}
            error={errors[`${place}.${key}`]}
          >
            <Input
              inputMode={key === "gigabytes" ? "decimal" : "numeric"}
              autoComplete="off"
              value={draft[key]}
              onChange={(e) => change({ ...draft, [key]: e.target.value })}
            />
          </Field>
        ))}
      </div>
    </fieldset>
  );
  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void save(settings.s3Enabled ? { local, s3 } : { local }, t.saved);
      }}
    >
      <p className="max-w-[80ch] text-text-2">{t.limitsHelp}</p>
      {group("local", t.localLimits, local, setLocal)}
      {settings.s3Enabled ? (
        group("s3", t.s3Limits, s3, setS3)
      ) : (
        <div>
          <p className="text-sm font-strong">{t.s3Limits}</p>
          <p className="text-text-2">
            {t.s3LimitsOff}{" "}
            <Link
              href="/settings/backup/storage"
              className="touch:inline-flex touch:min-h-tap touch:items-center"
            >
              {t.setUpS3}
            </Link>
          </p>
        </div>
      )}
      <div>
        <Button type="submit" variant="primary" disabled={busy}>
          {t.save}
        </Button>
      </div>
    </form>
  );
}
