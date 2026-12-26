"use client";

import type { TimeZoneGroup } from "@studio/core/workspace/time-zone";
import { Button, Field, selectClass, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { settingsText as t } from "../../lib/settings-text";
import { browserZone, saveTimeZone, zoneName } from "./save-time-zone";

export type TimeZoneFormProps = {
  csrfToken: string;
  /** Null while nobody has chosen one. */
  zone: string | null;
  groups: TimeZoneGroup[];
};

/** The time zone of the whole Studio, for posting times and the calendar. */
export function TimeZoneForm({ csrfToken, zone, groups }: TimeZoneFormProps) {
  const router = useRouter();
  const toast = useToast();
  const [value, setValue] = useState(zone ?? "");
  const [here, setHere] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setHere(browserZone()), []);
  // The banner on the same page can save it too.
  useEffect(() => setValue(zone ?? ""), [zone]);
  const listed = groups.some((g) => g.zones.some((z) => z.value === here));

  async function save() {
    setBusy(true);
    const problem = await saveTimeZone(csrfToken, value);
    setError(problem);
    setBusy(false);
    if (problem) return;
    toast.show({ title: t.zoneSaved, tone: "success" });
    router.refresh();
  }

  return (
    <section aria-labelledby="time-zone-heading" className="grid gap-3 rounded-lg bg-surface p-4 shadow-card">
      <h2 id="time-zone-heading" className="scroll-mt-20 text-md font-strong">
        {t.zoneHeading}
      </h2>
      <p className="max-w-[70ch] text-text-2">{t.zoneIntro}</p>
      <form
        className="grid max-w-[40rem] gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field id="time-zone" label={t.zoneLabel} error={error ?? undefined}>
          <select className={selectClass} value={value} onChange={(e) => setValue(e.target.value)}>
            {zone === null ? (
              <option value="" disabled>
                {t.zonePick}
              </option>
            ) : null}
            {groups.map(({ region, zones }) => (
              <optgroup key={region} label={region}>
                {zones.map((z) => (
                  <option key={z.value} value={z.value}>
                    {z.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={busy || !value || value === zone}>
            {t.zoneSave}
          </Button>
          {here && listed && here !== value ? (
            <Button onClick={() => setValue(here)} disabled={busy}>
              {t.zoneHere(zoneName(here))}
            </Button>
          ) : null}
        </div>
      </form>
    </section>
  );
}
