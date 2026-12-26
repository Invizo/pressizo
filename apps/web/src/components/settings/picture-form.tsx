"use client";

import { Button, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { postOwn } from "../../lib/post-own";
import { settingsText as t } from "../../lib/settings-text";
import { Avatar } from "../avatar";

/** The member's own picture. Without one the Studio shows their initials. */
export function PictureForm({
  csrfToken,
  name,
  email,
  picture,
  readOnly,
}: {
  csrfToken: string;
  name: string;
  email: string;
  picture: string | null;
  readOnly: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(path: string, body: unknown, done: string) {
    setBusy(true);
    setError(null);
    const result = await postOwn(path, csrfToken, body);
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.show({ title: done, tone: "success" });
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center gap-4">
      <Avatar name={name} email={email} src={picture} size={64} />
      {readOnly ? null : (
        <div className="grid min-w-0 flex-1 basis-56 gap-1">
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              aria-label={t.pictureHeading}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                // Cleared, so choosing the same file again after an error is a change too.
                event.target.value = "";
                if (file) void send("/api/account/picture", file, t.pictureSaved);
              }}
            />
            <Button
              onClick={() => fileRef.current?.click()}
              disabled={busy}
              aria-describedby={error ? "picture-help picture-error" : "picture-help"}
            >
              {busy ? t.pictureUploading : picture ? t.pictureReplace : t.pictureUpload}
            </Button>
            {picture ? (
              <Button
                onClick={() => void send("/api/account/picture/remove", {}, t.pictureRemoved)}
                disabled={busy}
              >
                {t.pictureRemove}
              </Button>
            ) : null}
          </div>
          <p id="picture-help" className="text-xs text-text-2">
            {t.pictureHelp}
          </p>
          {error ? (
            <p id="picture-error" role="alert" className="text-xs font-medium text-crit">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
