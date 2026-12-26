import { siteName } from "@studio/core/blog/site";
import { getSiteProfile } from "@studio/core/site/store";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import {
  listBlogApps,
  listPostAuthors,
  listPosts,
  POST_SORTS,
  POST_STATUSES,
  type PostStatus,
} from "@studio/core/blog/list";
import { formatInZone } from "@studio/core/blog/time";
import { db } from "@studio/core/db/client";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { listDeleted } from "@studio/github/blog/history";
import { ChevronLeftIcon, ChevronRightIcon, DeniedState, EmptyState, buttonClasses } from "@studio/ui";
import Link from "next/link";
import { redirect } from "next/navigation";
import { DeletedPosts } from "./deleted-posts";
import { PostFilters } from "./post-filters";
import { DEFAULT_ORDER, postsHref, type ShownPosts } from "./post-list-link";
import { PostTable } from "./post-table";
import { WritePostButton } from "./write-post-button";
import { PageHeader } from "../page-header";
import { blogText as t } from "../../lib/blog-text";
import { guardPage } from "../../lib/guard";
import { timeZone } from "../../lib/time-zone";

const PAGE_SIZE = 30;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export type PostSearch = Promise<{
  q?: string;
  app?: string;
  status?: string;
  author?: string;
  sort?: string;
  dir?: string;
  offset?: string;
}>;

/** The Posts page, and the Drafts page: the same list, held to the posts that are hidden from the site. */
export async function PostListPage({
  searchParams,
  drafts = false,
}: {
  searchParams: PostSearch;
  drafts?: boolean;
}) {
  const words = drafts ? t.drafts : t;
  const guard = await guardPage(["blog.view"], drafts ? "/posts/drafts" : "/posts");
  if (!guard.ok) {
    return (
      <>
        <PageHeader title={words.title} />
        <DeniedState what={`the ${words.title} page`} permission={guard.missing} title={t.deniedTitle} />
      </>
    );
  }
  const session = guard.session;
  const perms = effectivePermissions(session);
  const canWrite = perms.includes("blog.write");
  const scope = session.member.appScope;
  const zone = await timeZone();
  const query = await searchParams;

  const blogApps = await listBlogApps(db(), scope);

  const sort = POST_SORTS.find((s) => s === query.sort);
  const filters: ShownPosts = {
    drafts,
    q: (query.q ?? "").slice(0, 100),
    app: query.app && SLUG.test(query.app) ? query.app : "",
    status: drafts ? "hidden" : ((POST_STATUSES.find((s) => s === query.status) ?? "") as PostStatus | ""),
    author: (query.author ?? "").slice(0, 120),
    ...(sort ? { sort, dir: query.dir === "asc" ? "asc" : "desc" } : DEFAULT_ORDER),
  };
  const offset = Math.max(0, Number(query.offset ?? 0) || 0);
  const filtered = Boolean(filters.q || filters.app || filters.author || (filters.status && !drafts));

  const [{ items, total }, authors] = await Promise.all([
    listPosts(db(), session, {
      app: filters.app || null,
      status: filters.status || null,
      author: filters.author || null,
      search: filters.q,
      sort: filters.sort,
      dir: filters.dir,
      limit: PAGE_SIZE,
      offset,
    }),
    listPostAuthors(db(), session),
  ]);
  // The last page can empty itself, for example when its posts leave the tab they were listed in.
  if (offset > 0 && items.length === 0) redirect(postsHref(filters));
  const deleted = !drafts && perms.includes("blog.delete") ? await listDeleted({ db: db() }, session) : [];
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
      <PageHeader title={words.title}>{writeButton}</PageHeader>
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
          {items.length > 0 || filtered ? (
            // The padding keeps the grey table head off the card's outline, which is drawn inside its edge.
            <div className="rounded-lg bg-surface p-px shadow-card">
              <PostFilters apps={blogApps} authors={authors} shown={filters} />
              {items.length > 0 ? (
                <div className="border-t border-border">
                  <PostTable
                    key={postsHref(filters, offset)}
                    shown={filters}
                    siteName={site?.inStudio ? null : siteName(site)}
                    canPublish={perms.includes("blog.publish")}
                    csrfToken={csrfTokenFor(session.session.csrfSecret)}
                    rows={items.map((p) => ({
                      id: p.id,
                      title: p.title || t.untitled,
                      status: p.status,
                      appName: p.appName,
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
                    title={words.noMatchTitle}
                    description={words.noMatchBody}
                    className="shadow-none!"
                    action={
                      <Link href={drafts ? "/posts/drafts" : "/posts"} className={buttonClasses("default")}>
                        {t.clear}
                      </Link>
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
            <EmptyState
              title={words.emptyTitle}
              description={canWrite ? words.emptyBodyCan : words.emptyBodyCannot}
              action={writeButton ?? undefined}
            />
          )}
          {deleted.length > 0 ? (
            <DeletedPosts
              csrfToken={csrfTokenFor(session.session.csrfSecret)}
              items={deleted.map((d) => ({
                id: d.id,
                title: d.title,
                appName: d.appName,
                deletedLabel: formatInZone(d.deletedAt, zone),
              }))}
            />
          ) : null}
        </div>
      )}
    </>
  );
}
