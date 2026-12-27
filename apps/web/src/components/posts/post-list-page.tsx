import { siteName } from "@studio/core/blog/site";
import { getSiteProfile } from "@studio/core/site/store";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import { listBlogApps, listPostAuthors, listPosts, POST_SORTS, POST_STATUSES } from "@studio/core/blog/list";
import { formatInZone } from "@studio/core/blog/time";
import { db } from "@studio/core/db/client";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { listAppOptions } from "@studio/core/team/apps";
import { listDeleted } from "@studio/github/blog/history";
import { ChevronLeftIcon, ChevronRightIcon, DeniedState, EmptyState, buttonClasses } from "@studio/ui";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PostFilters } from "./post-filters";
import { DEFAULT_ORDER, postsHref, type ShownPosts } from "./post-list-link";
import { PostTable } from "./post-table";
import { TrashTable } from "./trash-table";
import { WritePostButton } from "./write-post-button";
import { PageHeader } from "../page-header";
import { AppLink } from "../shell/app-choice";
import { blogText as t } from "../../lib/blog-text";
import { chosenApp } from "../../lib/chosen-app";
import { guardPage } from "../../lib/guard";
import { timeZone } from "../../lib/time-zone";

const PAGE_SIZE = 30;

export type PostSearch = Promise<{
  q?: string;
  app?: string;
  status?: string;
  author?: string;
  sort?: string;
  dir?: string;
  offset?: string;
}>;

/** The Posts page. Its tabs hold every state of a post, the drafts and the trash included. */
export async function PostListPage({ searchParams }: { searchParams: PostSearch }) {
  const guard = await guardPage(["blog.view"], "/posts");
  if (!guard.ok) {
    return (
      <>
        <PageHeader title={t.title} />
        <DeniedState what={`the ${t.title} page`} permission={guard.missing} title={t.deniedTitle} />
      </>
    );
  }
  const session = guard.session;
  const perms = effectivePermissions(session);
  const canWrite = perms.includes("blog.write");
  const canDelete = perms.includes("blog.delete");
  const scope = session.member.appScope;
  const zone = await timeZone();
  const query = await searchParams;

  const [blogApps, allApps] = await Promise.all([listBlogApps(db(), scope), listAppOptions(db(), scope)]);
  const app = await chosenApp(query.app, allApps);
  // The chosen app stays in the filter when its blog is off, so the empty list says why it is empty.
  const offered = [
    ...blogApps,
    ...allApps.filter((a) => a.slug === app && !blogApps.some((b) => b.slug === app)),
  ];

  const sort = POST_SORTS.find((s) => s === query.sort);
  const filters: ShownPosts = {
    q: (query.q ?? "").slice(0, 100),
    app,
    status:
      query.status === "trash" && canDelete ? "trash" : (POST_STATUSES.find((s) => s === query.status) ?? ""),
    author: (query.author ?? "").slice(0, 120),
    ...(sort ? { sort, dir: query.dir === "asc" ? "asc" : "desc" } : DEFAULT_ORDER),
  };
  const offset = Math.max(0, Number(query.offset ?? 0) || 0);
  const status = filters.status;
  const inTrash = status === "trash";
  const filtered = Boolean(filters.q || filters.app || (filters.author && !inTrash));

  const [live, trash, authors] = await Promise.all([
    status === "trash"
      ? null
      : listPosts(db(), session, {
          app: filters.app || null,
          status: status || null,
          author: filters.author || null,
          search: filters.q,
          sort: filters.sort,
          dir: filters.dir,
          limit: PAGE_SIZE,
          offset,
        }),
    inTrash
      ? listDeleted({ db: db() }, session, { app: filters.app, search: filters.q, limit: PAGE_SIZE, offset })
      : null,
    listPostAuthors(db(), session),
  ]);
  const { items, total } = (live ?? trash)!;
  // The last page can empty itself, for example when its posts leave the tab they were listed in.
  if (offset > 0 && items.length === 0) redirect(postsHref(filters));
  // Without one post the tabs only appear for somebody whose last post is in the trash.
  const listed =
    items.length > 0 ||
    filtered ||
    status !== "" ||
    (canDelete && (await listDeleted({ db: db() }, session, { limit: 1 })).total > 0);
  const empty = filtered
    ? { title: t.noMatchTitle, body: t.noMatchBody }
    : status === "trash"
      ? { title: t.trash.emptyTitle, body: t.trash.emptyBody }
      : status === "hidden"
        ? { title: t.drafts.emptyTitle, body: canWrite ? t.drafts.emptyBodyCan : t.drafts.emptyBodyCannot }
        : status
          ? { title: t.tabEmptyTitle, body: t.tabEmptyBody(t.statuses[status]) }
          : { title: t.emptyTitle, body: canWrite ? t.emptyBodyCan : t.emptyBodyCannot };
  const to = offset + items.length;

  // The post starts in the app the list is filtered to, else in the first one; the editor can change it.
  const site = await getSiteProfile(db());
  const startApp = blogApps.find((a) => a.slug === filters.app) ?? blogApps[0];
  const writeButton =
    canWrite && startApp ? (
      <WritePostButton csrfToken={csrfTokenFor(session.session.csrfSecret)} app={startApp.slug} />
    ) : null;

  return (
    <>
      <PageHeader title={t.title}>{writeButton}</PageHeader>
      {blogApps.length === 0 ? (
        <EmptyState
          title={t.noAppsTitle}
          description={perms.includes("workspace.apps") ? t.noAppsBodyAdmin : t.noAppsBody}
          action={
            perms.includes("workspace.apps") ? (
              <a href="/integrations" className={buttonClasses("primary")}>
                Open Integrations
              </a>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {listed ? (
            // The padding keeps the grey table head off the card's outline, which is drawn inside its edge.
            <div className="rounded-lg bg-surface p-px shadow-card">
              <PostFilters apps={offered} authors={authors} shown={filters} canDelete={canDelete} />
              {trash && trash.items.length > 0 ? (
                <div className="border-t border-border">
                  <TrashTable
                    csrfToken={csrfTokenFor(session.session.csrfSecret)}
                    rows={trash.items.map((d) => ({
                      id: d.id,
                      title: d.title || t.untitled,
                      websites: t.websites([d.appName, ...d.sites.map((s) => s.name)], d.otherSites),
                      deleted: formatInZone(d.deletedAt, zone),
                    }))}
                  />
                </div>
              ) : live && live.items.length > 0 ? (
                <div className="border-t border-border">
                  <PostTable
                    key={postsHref(filters, offset)}
                    shown={filters}
                    siteName={site?.inStudio ? null : siteName(site)}
                    canPublish={perms.includes("blog.publish")}
                    csrfToken={csrfTokenFor(session.session.csrfSecret)}
                    rows={live.items.map((p) => ({
                      id: p.id,
                      title: p.title || t.untitled,
                      status: p.status,
                      websites: t.websites([p.appName, ...p.sites.map((s) => s.name)], p.otherSites),
                      authorName: p.authorName || t.unknownAuthor,
                      date:
                        p.status === "scheduled" && p.scheduledAt
                          ? formatInZone(p.scheduledAt, zone)
                          : formatInZone(new Date(p.date), "UTC", "d MMM yyyy"),
                      updated: formatInZone(p.updatedAt, zone),
                    }))}
                  />
                </div>
              ) : (
                <div className="border-t border-border">
                  <EmptyState
                    title={empty.title}
                    description={empty.body}
                    className="shadow-none!"
                    action={
                      filtered ? (
                        <AppLink
                          app=""
                          href={postsHref({ ...filters, q: "", app: "", author: "" })}
                          className={buttonClasses("default")}
                        >
                          {t.clear}
                        </AppLink>
                      ) : undefined
                    }
                  />
                </div>
              )}
              {total > 0 ? (
                <div className="flex items-center justify-center gap-2 border-t border-border p-2">
                  <p className="text-xs text-text-2" aria-live="polite">
                    {t.showing(offset + 1, to, total)}
                  </p>
                  {total > PAGE_SIZE ? (
                    <nav aria-label={t.pagesLabel} className="flex gap-1">
                      {offset > 0 ? (
                        <Link
                          href={postsHref(filters, Math.max(0, offset - PAGE_SIZE))}
                          aria-label={t.previous}
                          className={buttonClasses("default", "px-1! touch:min-w-tap")}
                        >
                          <ChevronLeftIcon />
                        </Link>
                      ) : null}
                      {to < total ? (
                        <Link
                          href={postsHref(filters, offset + PAGE_SIZE)}
                          aria-label={t.next}
                          className={buttonClasses("default", "px-1! touch:min-w-tap")}
                        >
                          <ChevronRightIcon />
                        </Link>
                      ) : null}
                    </nav>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : (
            <EmptyState title={empty.title} description={empty.body} action={writeButton ?? undefined} />
          )}
        </div>
      )}
    </>
  );
}
