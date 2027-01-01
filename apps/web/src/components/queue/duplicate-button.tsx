"use client";

import { Button } from "@studio/ui";
import { useState } from "react";
import { composeText as t } from "../../lib/compose-text";
import { duplicatePost } from "../compose/share-dialog";

/** Copies a post into a new draft and opens it. What went wrong stands next to the button. */
export function DuplicateButton({ csrfToken, postId }: { csrfToken: string; postId: string }) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  return (
    <>
      <Button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const why = await duplicatePost(csrfToken, postId);
          setRefused(why);
          if (why) setBusy(false);
        }}
      >
        {busy ? t.duplicating : t.duplicate}
      </Button>
      {refused ? (
        <p role="alert" className="text-sm font-medium text-crit">
          {refused}
        </p>
      ) : null}
    </>
  );
}
