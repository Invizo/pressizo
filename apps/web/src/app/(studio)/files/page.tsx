import { csrfTokenFor } from "@studio/core/auth/csrf";
import { listMedia, mediaApps, usageCounts, type MediaFilters } from "@studio/core/media/service";
import { mediaView } from "@studio/core/media/http";
import { db } from "@studio/core/db/client";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { listAppOptions } from "@studio/core/team/apps";
import { DeniedState } from "@studio/ui";
import type { Metadata } from "next";
import { FilesManager } from "../../../components/files/files-manager";
import { PageHeader } from "../../../components/page-header";
import { filesText as t } from "../../../lib/files-text";
import { guardPage } from "../../../lib/guard";

export const metadata: Metadata = { title: "Files" };
export const dynamic = "force-dynamic";

const PAGE_SIZE = 48;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

type Search = Promise<{ q?: string; app?: string; type?: string; view?: string; offset?: string }>;

export default async function FilesPage({ searchParams }: { searchParams: Search }) {
  const guard = await guardPage(["blog.view"], "/files");
  if (!guard.ok) {
    return (
      <>
        <PageHeader title={t.title} />
        <DeniedState what="the Files page" permission={guard.missing} title={t.deniedTitle} />
      </>
    );
  }
  const query = await searchParams;
  const session = guard.session;
  const database = db();
  const scope = session.member.appScope;
  const canUpload = effectivePermissions(session).includes("blog.upload") && scope?.length !== 0;
  const app = query.app && SLUG.test(query.app) ? query.app : "";
  // Uploads are shared by every app. Older files can still belong to one, and only then is there an app to filter by.
  const [appOptions, withFiles] = await Promise.all([
    listAppOptions(database, scope),
    mediaApps(database, session),
  ]);
  const owners = appOptions.filter((a) => withFiles.includes(a.slug) || a.slug === app);
  const sources =
    owners.length > 0 || app
      ? [...owners.map((a) => ({ value: a.slug, label: a.name })), { value: "company", label: t.sharedFiles }]
      : [];

  const type = query.type === "image" || query.type === "video" ? query.type : "";
  const search = (query.q ?? "").slice(0, 100);
  const offset = Math.max(0, Number(query.offset ?? 0) || 0);
  const filters: MediaFilters = {
    app: app && app !== "company" ? app : null,
    scope: app === "company" ? "company" : undefined,
    type: type || undefined,
    search,
    limit: PAGE_SIZE,
    offset,
  };
  const { items, total } = await listMedia(database, session, filters);
  const counts = await usageCounts(database, items);

  return (
    <>
      <PageHeader title={t.title} />
      <FilesManager
        csrfToken={csrfTokenFor(session.session.csrfSecret)}
        canUpload={canUpload}
        sources={sources}
        items={items.map((r) => mediaView(r, counts.get(r.id) ?? 0))}
        total={total}
        offset={offset}
        pageSize={PAGE_SIZE}
        filters={{ q: search, app, type }}
        view={query.view === "list" ? "list" : "grid"}
      />
    </>
  );
}
