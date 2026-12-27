"use client";

import type { PostStorage } from "@studio/core/site/storage";
import { Badge, Button, useToast } from "@studio/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { storageText as t } from "../../lib/storage-text";
import { Choice, Choices } from "../forms/choice";
import { Alert } from "./alert";
import { send } from "./send";

export type PostStorageView = {
  /** Null while nobody has chosen and GitHub is not in use either. */
  chosen: PostStorage | null;
  /** The connected repository, which choosing the Studio disconnects. */
  repository: string | null;
  /** Posts that are on GitHub now and would be copied. */
  postsOnGithub: number;
};

/** The first question of the page: where posts are kept. What it takes to use GitHub is shown after GitHub is chosen. */
export function PostStorageChoice({
  storage,
  canChange,
  csrfToken,
}: {
  storage: PostStorageView;
  canChange: boolean;
  csrfToken: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const { chosen, repository, postsOnGithub } = storage;
  const [picked, setPicked] = useState<PostStorage | null>(chosen);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changes = picked !== null && picked !== chosen;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!changes || busy) return;
    setBusy(true);
    setError(null);
    const result = await send("/api/posts-storage", csrfToken, { storage: picked });
    setBusy(false);
    if (!result.ok) {
      setError(result.message ?? t.failed);
      return;
    }
    const posts = typeof result.data?.posts === "number" ? result.data.posts : 0;
    toast.show({ title: picked === "studio" ? t.nowStudio(posts) : t.nowGithub, tone: "success" });
    router.refresh();
  }

  function pick(next: PostStorage) {
    setPicked(next);
    setError(null);
  }

  return (
    <section aria-labelledby="storage-heading" className="rounded-lg bg-surface p-4 shadow-card desktop:p-5">
      <form onSubmit={save} className="grid gap-4">
        <Choices
          legend={
            <h2 id="storage-heading" className="text-md font-strong">
              {t.heading}
            </h2>
          }
        >
          <Choice
            name="post-storage"
            checked={picked === "studio"}
            disabled={!canChange || busy}
            onChange={() => pick("studio")}
            label={
              chosen === null ? (
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {t.studio} <Badge tone="ok">{t.recommended}</Badge>
                </span>
              ) : (
                t.studio
              )
            }
            help={t.studioHelp}
          />
          <Choice
            name="post-storage"
            checked={picked === "github"}
            disabled={!canChange || busy}
            onChange={() => pick("github")}
            label={t.github}
            help={t.githubHelp}
          />
        </Choices>
        {canChange ? null : <p className="text-xs text-text-2">{t.noPermission}</p>}
        {error ? <Alert>{error}</Alert> : null}
        {changes ? (
          <div className="grid justify-items-start gap-3 border-t border-border pt-4">
            {chosen !== null || postsOnGithub > 0 ? (
              <p className="max-w-[70ch] text-text-2" data-testid="storage-effect">
                {picked === "studio" ? t.toStudio(postsOnGithub, repository) : t.toGithub}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="primary" className="min-h-9 px-4" disabled={busy}>
                {busy ? t.saving : picked === "studio" ? t.useStudio : t.useGithub}
              </Button>
              {chosen === null ? null : (
                <Button type="button" className="min-h-9 px-4" onClick={() => pick(chosen)} disabled={busy}>
                  {t.cancel}
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </form>
    </section>
  );
}
