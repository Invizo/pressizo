"use client";

import type { PostStatus } from "@studio/core/blog/list";
import { cn, Input } from "@studio/ui";
import { blogText as t } from "../../lib/blog-text";
import { filterBox, filterSelect, toolbarLink } from "../toolbar-classes";
import { AppLink } from "../shell/app-choice";
import { StatusTabs } from "../status-tabs";
import { useListFilters } from "../use-list-filters";
import { postsHref, type ShownPosts } from "./post-list-link";

const STATUSES = Object.keys(t.statuses) as PostStatus[];
const tabName = (tab: ShownPosts["status"]) =>
  tab === "" ? t.allTab : tab === "trash" ? t.trashTab : tab === "hidden" ? t.draftsTab : t.statuses[tab];
const SORTS = Object.entries(t.sorts);

/**
 * The status tabs, the search and the filters. Each applies as soon as it changes and lives in the address, so a
 * filtered list can be shared. It is still a GET form: without JavaScript, Enter in the search applies everything.
 */
export function PostFilters({
  apps,
  authors,
  shown,
  canDelete,
}: {
  apps: { slug: string; name: string }[];
  authors: string[];
  shown: ShownPosts;
  /** Only who may delete posts is offered the trash. */
  canDelete: boolean;
}) {
  const { pending, chosen, typed, setTyped, go } = useListFilters(shown, postsHref);
  const filtered = Boolean(shown.q || shown.app || shown.author);
  const trash = shown.status === "trash";
  const tabs: ShownPosts["status"][] = ["", ...STATUSES, ...(canDelete ? (["trash"] as const) : [])];
  return (
    <div aria-busy={pending}>
      <StatusTabs
        label={t.tabsLabel}
        tabs={tabs.map((status) => ({
          href: postsHref({ ...shown, status, ...(status === "trash" ? { author: "" } : {}) }),
          label: tabName(status),
          current: shown.status === status,
        }))}
      />
      <form
        method="get"
        action="/posts"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          go({});
        }}
        className="flex flex-wrap items-stretch gap-2 p-2"
      >
        {shown.status ? <input type="hidden" name="status" value={shown.status} /> : null}
        <input type="hidden" name="sort" value={shown.sort} />
        <input type="hidden" name="dir" value={shown.dir} />
        <Input
          id="posts-q"
          type="search"
          name="q"
          aria-label={t.searchLabel}
          placeholder={t.searchPlaceholder}
          maxLength={100}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className="flex-1 basis-56 phone:basis-full"
        />
        <label className={cn(filterBox, "phone:flex-auto phone:basis-2/5")}>
          {t.appLabel}:
          <select
            id="posts-app"
            name="app"
            className={filterSelect}
            value={chosen.app}
            onChange={(e) => go({ app: e.target.value })}
          >
            <option value="">{t.allApps}</option>
            {apps.map((a) => (
              <option key={a.slug} value={a.slug}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        {trash ? null : (
          <>
            <label className={cn(filterBox, "max-w-64 phone:flex-auto phone:basis-2/5")}>
              {t.authorLabel}:
              <select
                id="posts-author"
                name="author"
                className={filterSelect}
                value={chosen.author}
                onChange={(e) => go({ author: e.target.value })}
              >
                <option value="">{t.allAuthors}</option>
                {authors.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </label>
            {/* On a phone the columns that sort the table are folded under the title, so the order is chosen here. */}
            <div className="hidden phone:flex phone:w-full">
              <label className={cn(filterBox, "flex-1")}>
                {t.sortLabel}:
                <select
                  className={filterSelect}
                  value={`${chosen.sort}-${chosen.dir}`}
                  onChange={(e) => {
                    const [sort, dir] = e.target.value.split("-") as [ShownPosts["sort"], ShownPosts["dir"]];
                    go({ sort, dir });
                  }}
                >
                  {SORTS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </>
        )}
        {filtered ? (
          <AppLink
            app=""
            href={postsHref({ ...shown, q: "", app: "", author: "" })}
            onClick={() => setTyped("")}
            className={toolbarLink}
          >
            {t.clear}
          </AppLink>
        ) : null}
      </form>
    </div>
  );
}
