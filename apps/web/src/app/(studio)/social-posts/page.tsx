import { csrfTokenFor } from "@studio/core/auth/csrf";
import { formatInZone, toLocalInput } from "@studio/core/blog/time";
import { db } from "@studio/core/db/client";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { listAppOptions } from "@studio/core/team/apps";
import { NETWORK_NAMES, OFFERED_NETWORK_IDS } from "@studio/networks/media-limits";
import { listSocialAuthors, listSocialPage } from "@studio/networks/publishing/list";
import { SOCIAL_SORTS, SOCIAL_TABS, usualOrder } from "@studio/networks/publishing/tabs";
import { buttonClasses, DeniedState, EmptyState } from "@studio/ui";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ListPager } from "../../../components/list-pager";
import { PageHeader } from "../../../components/page-header";
import { AppLink } from "../../../components/shell/app-choice";
import { SocialFilters } from "../../../components/social/social-filters";
import { socialHref, type ShownSocial } from "../../../components/social/social-list-link";
import { SocialTable } from "../../../components/social/social-table";
import { chosenApp } from "../../../lib/chosen-app";
import { guardPage } from "../../../lib/guard";
import { publishDeps } from "../../../lib/publishing";
import { socialPostsText as t } from "../../../lib/social-posts-text";
import { timeZone } from "../../../lib/time-zone";

export const metadata: Metadata = { title: "Social posts" };
export const dynamic = "force-dynamic";

const PAGE_SIZE = 30;

type Search = Promise<
  Partial<Record<"q" | "app" | "status" | "network" | "author" | "sort" | "dir" | "offset", string>>
>;

/** Every social post in one list, as Posts is for the blog: what is a draft, what is due, what went out where, what failed. */
export default async function SocialPostsPage({ searchParams }: { searchParams: Search }) {
  const guard = await guardPage(["social.draft"], "/social-posts");
  if (!guard.ok)
    return (
      <>
        <PageHeader title={t.title} />
        <DeniedState what={t.deniedWhat} permission={guard.missing} title={t.deniedTitle} />
      </>
    );
  const session = guard.session;
  const perms = effectivePermissions(session);
  const [query, zone, deps] = await Promise.all([searchParams, timeZone(), publishDeps()]);
  const apps = await listAppOptions(db(), session.member.appScope);

  const status = SOCIAL_TABS.find((s) => s === query.status) ?? "";
  const sort = SOCIAL_SORTS.find((s) => s === query.sort);
  const shown: ShownSocial = {
    q: (query.q ?? "").slice(0, 100),
    app: await chosenApp(query.app, apps),
    status,
    network: OFFERED_NETWORK_IDS.find((id) => id === query.network) ?? "",
    author: (query.author ?? "").slice(0, 120),
    ...(sort ? { sort, dir: query.dir === "asc" ? "asc" : "desc" } : usualOrder(status || null)),
  };
  const offset = Math.max(0, Number(query.offset ?? 0) || 0);
  const filtered = Boolean(shown.q || shown.app || shown.network || shown.author);
  const [{ items, total, counts }, authors] = await Promise.all([
    listSocialPage(deps, session, {
      app: shown.app || null,
      network: shown.network || null,
      author: shown.author || null,
      search: shown.q,
      tab: status || null,
      sort: shown.sort,
      dir: shown.dir,
      limit: PAGE_SIZE,
      offset,
    }),
    listSocialAuthors(deps, session),
  ]);
  // The last page can empty itself, for example when its posts go out and leave the tab.
  if (offset > 0 && items.length === 0) redirect(socialHref(shown));

  const now = Date.now();
  const to = offset + items.length;
  const write = (
    <a href="/compose" className={buttonClasses("primary")}>
      {t.writePost}
    </a>
  );
  // Without one post the tabs would only hold zeros.
  if (!filtered && SOCIAL_TABS.every((tab) => counts[tab] === 0))
    return (
      <>
        <PageHeader title={t.title} />
        <EmptyState title={t.emptyTitle} description={t.emptyBody} action={write} />
      </>
    );
  const empty = filtered
    ? { title: t.noMatchTitle, body: t.noMatchBody }
    : status
      ? t.tabEmpty[status]
      : { title: t.emptyTitle, body: t.emptyBody };

  return (
    <>
      <PageHeader title={t.title}>{write}</PageHeader>
      {/* The padding keeps the grey table head off the card's outline, which is drawn inside its edge. */}
      <div className="rounded-lg bg-surface p-px shadow-card">
        <SocialFilters
          apps={apps}
          networks={OFFERED_NETWORK_IDS.map((id) => ({ id, name: NETWORK_NAMES[id] }))}
          authors={authors}
          counts={counts}
          shown={shown}
        />
        <div className="border-t border-border">
          {items.length > 0 ? (
            <SocialTable
              csrfToken={csrfTokenFor(session.session.csrfSecret)}
              timeZone={zone}
              canApprove={perms.includes("social.approve")}
              shown={shown}
              rows={items.map((i) => ({
                id: i.id,
                text: i.text.length > 300 ? `${i.text.slice(0, 300).trimEnd()}...` : i.text,
                status: i.status,
                deliveries: i.deliveries,
                can: i.can,
                author: i.authorName,
                at: i.at ? formatInZone(i.at, zone) : null,
                atInput: i.at ? toLocalInput(i.at, zone) : "",
                updated: formatInZone(i.updatedAt, zone),
                picture: i.pictureId ? `/api/media/${i.pictureId}/file?size=thumb` : null,
                reactions: i.reactions,
                clicks: i.clicks,
                moving:
                  i.status === "publishing" ||
                  (i.status === "queued" &&
                    i.at !== null &&
                    i.at.getTime() <= now &&
                    i.deliveries.some((d) => d.status !== "paused")),
              }))}
            />
          ) : (
            <EmptyState
              title={empty.title}
              description={empty.body}
              className="shadow-none!"
              action={
                filtered ? (
                  <AppLink
                    app=""
                    href={socialHref({ ...shown, q: "", app: "", network: "", author: "" })}
                    className={buttonClasses("default")}
                  >
                    {t.clear}
                  </AppLink>
                ) : undefined
              }
            />
          )}
        </div>
        {total > 0 ? (
          <ListPager
            showing={`${t.showing(offset + 1, to, total)}. ${t.zone(zone)}`}
            label={t.pagesLabel}
            previous={
              offset > 0
                ? { href: socialHref(shown, Math.max(0, offset - PAGE_SIZE)), label: t.previous }
                : null
            }
            next={to < total ? { href: socialHref(shown, offset + PAGE_SIZE), label: t.next } : null}
          />
        ) : null}
      </div>
    </>
  );
}
