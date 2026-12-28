"use client";

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Input,
  useToast,
} from "@studio/ui";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { integrationsText as t } from "../../lib/integrations-text";
import { send } from "./send";

/** Another name for an app that was added by hand. */
export function RenameApp({ app, csrfToken }: { app: { slug: string; name: string }; csrfToken: string }) {
  const id = useId();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(app.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function rename(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await send(`/api/apps/${app.slug}`, csrfToken, { name }, "PATCH");
    setBusy(false);
    if (!result.ok) return setError(result.message ?? t.failed);
    setOpen(false);
    toast.show({ title: t.appRenamed(String(result.data?.name ?? name)), tone: "success" });
    router.refresh();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setName(app.name);
        setError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button aria-label={t.renameAppLabel(app.name)}>{t.renameApp}</Button>
      </DialogTrigger>
      <DialogContent
        title={t.renameAppLabel(app.name)}
        description={t.renameAppBody}
        footer={
          <>
            <DialogClose asChild>
              <Button>{t.cancel}</Button>
            </DialogClose>
            <Button variant="primary" type="submit" form={`${id}-form`} disabled={busy || !name.trim()}>
              {t.saveAppName}
            </Button>
          </>
        }
      >
        <form id={`${id}-form`} onSubmit={(event) => void rename(event)} noValidate>
          <Field id={id} label={t.appName} error={error ?? undefined}>
            <Input value={name} autoComplete="off" onChange={(event) => setName(event.target.value)} />
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
