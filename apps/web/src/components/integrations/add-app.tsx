"use client";

import { Button, Field, Input, cn, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { storageText as t } from "../../lib/storage-text";
import { send } from "./send";

/** Adds an app by its name. Shown while posts are kept in the Studio, where no repository says which apps there are. */
export function AddApp({
  csrfToken,
  inDialog = false,
  onAdded,
}: {
  csrfToken: string;
  /** Alone in a dialog: no line above it, and the name can be typed at once. */
  inDialog?: boolean;
  onAdded?: (slug: string) => void;
}) {
  // The form can be on the page and in the app switcher's dialog at once.
  const id = useId();
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  async function add(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await send("/api/apps", csrfToken, { name });
    setBusy(false);
    if (!result.ok) {
      setError(result.message ?? t.failed);
      field.current?.focus();
      return;
    }
    toast.show({ title: t.appAdded(String(result.data?.name ?? name)), tone: "success" });
    setName("");
    router.refresh();
    if (typeof result.data?.slug === "string") onAdded?.(result.data.slug);
  }

  return (
    <form
      onSubmit={add}
      className={cn("flex flex-wrap items-start gap-2", !inDialog && "border-t border-border pt-4")}
      noValidate
    >
      <div className="min-w-48 max-w-sm flex-1 basis-48">
        <Field id={id} label={t.addAppLabel} help={t.addAppHelp} error={error ?? undefined}>
          <Input
            ref={field}
            autoFocus={inDialog}
            value={name}
            readOnly={busy}
            autoComplete="off"
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
          />
        </Field>
      </div>
      <Button type="submit" className="mt-6 min-h-8" disabled={busy}>
        {busy ? t.addingApp : t.addApp}
      </Button>
    </form>
  );
}
