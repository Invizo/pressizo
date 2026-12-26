"use client";

import { Button } from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { settingsText as t } from "../../lib/settings-text";
import { browserZone, saveTimeZone, zoneName } from "../settings/save-time-zone";

/** Shown on every page until an Owner has chosen the time zone. The Owner can take the one of their computer here. */
export function TimeZoneBanner({ csrfToken, canChoose }: { csrfToken: string; canChoose: boolean }) {
  const router = useRouter();
  const [here, setHere] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setHere(browserZone()), []);

  async function take(zone: string) {
    setBusy(true);
    const problem = await saveTimeZone(csrfToken, zone);
    setError(problem);
    setBusy(false);
    if (!problem) router.refresh();
  }

  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 bg-warn-bg px-4 py-2 text-warn phone:px-3"
    >
      <p className="flex-1 basis-64 font-medium">{canChoose ? t.zoneMissingOwner : t.zoneMissing}</p>
      {error ? <p className="text-xs font-medium">{error}</p> : null}
      {canChoose ? (
        <>
          {here ? (
            <Button onClick={() => void take(here)} disabled={busy}>
              {t.zoneHere(zoneName(here))}
            </Button>
          ) : null}
          <Link
            href="/settings#time-zone-heading"
            className="inline-flex min-h-9 items-center font-medium text-warn underline touch:min-h-tap"
          >
            {t.zoneOther}
          </Link>
        </>
      ) : null}
    </div>
  );
}
