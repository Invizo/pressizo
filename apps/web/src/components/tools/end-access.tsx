"use client";

import { Button, Dialog, DialogClose, DialogContent, DialogTrigger } from "@studio/ui";
import { useRef, useState } from "react";
import { toolsText as t } from "../../lib/tools-text";

/** The button that ends something for good, after a question that says what stops. */
export function EndAccess({
  words,
  disabled,
  onEnd,
  onEnded,
}: {
  words: { button: string; label: string; title: string; body: string; confirm: string; busy: string };
  disabled: boolean;
  /** Ends it. False when that failed; the reason is shown by then. */
  onEnd: () => Promise<boolean>;
  /** The dialog has closed after a success, so the focus can move. */
  onEnded: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ended = useRef(false);

  async function confirm() {
    setBusy(true);
    ended.current = await onEnd();
    setBusy(false);
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button disabled={disabled} aria-label={words.label}>
          {words.button}
        </Button>
      </DialogTrigger>
      <DialogContent
        title={words.title}
        description={words.body}
        onCloseAutoFocus={(e) => {
          if (!ended.current) return;
          ended.current = false;
          e.preventDefault();
          onEnded();
        }}
        footer={
          <>
            <DialogClose asChild>
              <Button>{t.cancel}</Button>
            </DialogClose>
            <Button variant="critical" onClick={confirm} disabled={busy}>
              {busy ? words.busy : words.confirm}
            </Button>
          </>
        }
      />
    </Dialog>
  );
}
