"use client";

import { Button } from "@studio/ui";
import { useState } from "react";
import { rolesText } from "../../lib/roles-text";

/** Shown on every page while the member previews the Studio as another role. */
export function PreviewBanner({ roleName, csrfToken }: { roleName: string; csrfToken: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function exit() {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch("/api/account/preview/exit", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: "{}",
        credentials: "same-origin",
      });
      if (res.ok) {
        window.location.assign("/team/roles");
        return;
      }
    } catch {
      // handled below
    }
    setBusy(false);
    setFailed(true);
  }

  return (
    <div
      role="status"
      data-preview-banner
      className="sticky top-14 z-20 flex flex-wrap items-center gap-x-3 gap-y-1 bg-warn-bg px-4 py-2 text-warn phone:px-3"
    >
      <p className="flex-1 basis-64 font-medium">
        <span className="font-strong">{rolesText.previewBanner(roleName)}</span>
        {". "}
        {rolesText.previewReadOnly}
      </p>
      {failed ? <span className="text-xs font-medium">{rolesText.previewFailed}</span> : null}
      <Button onClick={exit} disabled={busy}>
        {rolesText.previewExit}
      </Button>
    </div>
  );
}
