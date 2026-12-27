"use client";

import { Dialog, DialogContent, buttonClass, messages } from "@studio/ui";
import Link from "next/link";
import { AddApp } from "../integrations/add-app";

/** "Add new app" of the app switcher. The caller gets the focus back, because the menu item that opened this is gone. */
export function AddAppDialog({
  open,
  onOpenChange,
  byName,
  csrfToken,
  onAdded,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** False while a repository says which apps there are: then this tells where to add one. */
  byName: boolean;
  csrfToken: string;
  onAdded: (slug: string) => void;
  onClosed: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={messages.shell.addApp}
        description={byName ? undefined : messages.shell.addAppElsewhere}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
        footer={
          byName ? undefined : (
            <Link href="/integrations" className={buttonClass("primary")} onClick={() => onOpenChange(false)}>
              {messages.actions.openIntegrations}
            </Link>
          )
        }
      >
        {byName ? (
          <AddApp
            csrfToken={csrfToken}
            inDialog
            onAdded={(slug) => {
              onAdded(slug);
              onOpenChange(false);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
