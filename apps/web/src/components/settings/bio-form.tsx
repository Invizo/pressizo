"use client";

import { Button, Field, Textarea, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { postOwn } from "../../lib/post-own";
import { settingsText as t } from "../../lib/settings-text";

/** What the member says about themselves under the posts they write. */
export function BioForm({ csrfToken, bio, longest }: { csrfToken: string; bio: string; longest: number }) {
  const router = useRouter();
  const toast = useToast();
  const [value, setValue] = useState(bio);
  const [saved, setSaved] = useState(bio);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    const result = await postOwn<{ bio: string }>("/api/account/bio", csrfToken, { bio: value });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setValue(result.data.bio);
    setSaved(result.data.bio);
    toast.show({ title: t.bioSaved, tone: "success" });
    router.refresh();
  }

  return (
    <form
      className="grid max-w-[40rem] gap-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field id="profile-bio" label={t.bioLabel} help={t.bioHelp(longest)} error={error ?? undefined}>
        <Textarea rows={4} value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      <div>
        <Button type="submit" disabled={busy || value.trim() === saved}>
          {t.saveBio}
        </Button>
      </div>
    </form>
  );
}
