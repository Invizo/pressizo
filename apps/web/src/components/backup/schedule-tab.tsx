import { Button, Field, Input } from "@studio/ui";
import { useState } from "react";
import { backupText as t } from "../../lib/backup-text";
import type { TabProps } from "./backup-panel";
import { useSave } from "./use-save";

export function ScheduleTab({ view: { settings, zone }, csrfToken }: TabProps) {
  const { save, busy, errors } = useSave(csrfToken);
  const [frequency, setFrequency] = useState(settings.frequency);
  const [timeout, setTimeout] = useState(String(settings.timeoutSeconds));
  const on = settings.enabled;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>{on ? t.scheduleOn : t.scheduleOff}</p>
        <Button
          variant={on ? "default" : "primary"}
          disabled={busy}
          onClick={() => void save({ enabled: !on }, on ? t.disabled : t.enabled)}
        >
          {on ? t.disable : t.enable}
        </Button>
      </div>
      <form
        noValidate
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save({ frequency, timeoutSeconds: timeout }, t.saved);
        }}
      >
        <div className="grid gap-4 @2xl:grid-cols-3">
          <Field id="backup-frequency" label={t.frequency} help={t.frequencyHelp} error={errors.frequency}>
            <Input
              autoComplete="off"
              spellCheck={false}
              value={frequency}
              onChange={(e) => setFrequency(e.target.value)}
            />
          </Field>
          <Field id="backup-zone" label={t.zone} help={t.zoneHelp}>
            <Input value={zone} readOnly className="bg-surface-2" />
          </Field>
          <Field id="backup-timeout" label={t.timeout} help={t.timeoutHelp} error={errors.timeoutSeconds}>
            <Input
              inputMode="numeric"
              autoComplete="off"
              value={timeout}
              onChange={(e) => setTimeout(e.target.value)}
            />
          </Field>
        </div>
        <div className="grid max-w-[80ch] gap-2 text-text-2">
          <p>{t.holds}</p>
          <p>
            {t.keysBefore} <code>ENCRYPTION_KEY</code> and <code>AUTH_SECRET</code> {t.keysAfter}
          </p>
        </div>
        <div>
          <Button type="submit" variant="primary" disabled={busy}>
            {t.save}
          </Button>
        </div>
      </form>
    </>
  );
}
