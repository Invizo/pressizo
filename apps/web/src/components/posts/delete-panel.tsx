"use client";

import { DELETE_WORD } from "@studio/core/blog/delete-word";
import { Button, Dialog, DialogClose, DialogContent, DialogTrigger, Field, Input } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useEditorWords } from "./editor-words";
import { Fold } from "./fold";

type Props = { postId: string; csrfToken: string };

/** Deleting a post: the member types DELETE first; the delete is a commit. */
export function DeletePanel({ postId, csrfToken }: Props) {
  const t = useEditorWords();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/posts/${postId}/delete`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ confirm: typed }),
      });
      const data = (await res.json()) as { message?: string };
      if (res.ok) {
        router.push("/posts");
        router.refresh();
        return;
      }
      setError(data.message ?? "The post could not be deleted.");
    } catch {
      setError("The Studio could not be reached. Nothing was deleted.");
    }
    setBusy(false);
  }

  return (
    <Fold title={t.delTitle} testId="delete">
      <p className="text-sm text-text-2">{t.delIntro}</p>
      <div>
        <Dialog
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) {
              setTyped("");
              setError("");
            }
          }}
        >
          <DialogTrigger asChild>
            <Button type="button">{t.delButton}</Button>
          </DialogTrigger>
          <DialogContent
            title={t.delDialogTitle}
            footer={
              <>
                <DialogClose asChild>
                  <Button type="button">Cancel</Button>
                </DialogClose>
                <Button
                  type="submit"
                  form="delete-post-form"
                  variant="primary"
                  disabled={busy || typed.trim() !== DELETE_WORD}
                >
                  {busy ? t.delDeleting : t.delConfirm}
                </Button>
              </>
            }
          >
            <form id="delete-post-form" onSubmit={submit} className="grid gap-3">
              <Field
                id="delete-post-confirm"
                label={
                  <>
                    {t.delTypeBefore} <strong className="font-strong text-crit">{DELETE_WORD}</strong>{" "}
                    {t.delTypeAfter}
                  </>
                }
                error={error || undefined}
              >
                <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
              </Field>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </Fold>
  );
}
