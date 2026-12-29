"use client";

import { Button, Field, Input, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { settingsText as t } from "../../lib/settings-text";
import { putSetting } from "./save-time-zone";

/** The name that stands on a doc on paper. */
export function WorkspaceNameForm({
  csrfToken,
  name,
  longest,
}: {
  csrfToken: string;
  name: string;
  longest: number;
}) {
  const router = useRouter();
  const toast = useToast();
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    const problem = await putSetting(csrfToken, "name", { name: value });
    setError(problem);
    setBusy(false);
    if (problem) return;
    toast.show({ title: t.companySaved, tone: "success" });
    router.refresh();
  }

  return (
    <section aria-labelledby="company-heading" className="grid gap-3 rounded-lg bg-surface p-4 shadow-card">
      <h2 id="company-heading" className="text-md font-strong">
        {t.companyHeading}
      </h2>
      <p className="max-w-[70ch] text-text-2">{t.companyIntro}</p>
      <form
        className="grid max-w-[40rem] gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field id="company-name" label={t.companyLabel} error={error ?? undefined}>
          <Input
            value={value}
            maxLength={longest}
            autoComplete="organization"
            onChange={(e) => setValue(e.target.value)}
          />
        </Field>
        <div>
          <Button type="submit" variant="primary" disabled={busy || value.trim() === name}>
            {t.companySave}
          </Button>
        </div>
      </form>
    </section>
  );
}
