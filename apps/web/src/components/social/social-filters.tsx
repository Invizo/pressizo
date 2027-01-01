"use client";

import type { NetworkId } from "@studio/networks/media-limits";
import { SOCIAL_TABS, type SocialTab } from "@studio/networks/publishing/tabs";
import { cn, Input } from "@studio/ui";
import { socialPostsText as t } from "../../lib/social-posts-text";
import { AppLink } from "../shell/app-choice";
import { StatusTabs } from "../status-tabs";
import { filterBox, filterSelect, toolbarLink } from "../toolbar-classes";
import { useListFilters } from "../use-list-filters";
import { socialHref, tabHref, type ShownSocial } from "./social-list-link";

const SORTS = Object.entries(t.sorts);
const box = cn(filterBox, "max-w-64 phone:flex-auto phone:basis-2/5");

/** The tabs, the search and the filters of the list. Still a GET form: without JavaScript, Enter applies everything. */
export function SocialFilters({
  apps,
  networks,
  authors,
  counts,
  shown,
}: {
  apps: { slug: string; name: string }[];
  networks: { id: NetworkId; name: string }[];
  authors: string[];
  /** Posts in each tab under the filters on screen. */
  counts: Record<SocialTab, number>;
  shown: ShownSocial;
}) {
  const { pending, chosen, typed, setTyped, go } = useListFilters(shown, socialHref);
  const all = SOCIAL_TABS.reduce((n, tab) => n + counts[tab], 0);
  return (
    <div aria-busy={pending}>
      <StatusTabs
        label={t.tabsLabel}
        tabs={[
          { href: tabHref(shown, ""), label: t.allTab, current: shown.status === "", count: all },
          ...SOCIAL_TABS.map((tab) => ({
            href: tabHref(shown, tab),
            label: t.tabs[tab],
            current: shown.status === tab,
            count: counts[tab],
          })),
        ]}
      />
      <form
        method="get"
        action="/social-posts"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          go({});
        }}
        className="flex flex-wrap items-stretch gap-2 p-2"
      >
        {shown.status ? <input type="hidden" name="status" value={shown.status} /> : null}
        <Input
          type="search"
          name="q"
          aria-label={t.searchLabel}
          placeholder={t.searchPlaceholder}
          maxLength={100}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className="flex-1 basis-56 phone:basis-full"
        />
        <label className={box}>
          {t.appLabel}:
          <select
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
        <label className={box}>
          {t.networkLabel}:
          <select
            name="network"
            className={filterSelect}
            value={chosen.network}
            onChange={(e) => go({ network: e.target.value as NetworkId | "" })}
          >
            <option value="">{t.allNetworks}</option>
            {networks.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        </label>
        <label className={box}>
          {t.authorLabel}:
          <select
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
        {/* On a phone the columns that sort the table are folded under the text, so the order is chosen here. */}
        <label className={cn(filterBox, "hidden phone:flex phone:flex-auto phone:basis-2/5")}>
          {t.sortLabel}:
          <select
            className={filterSelect}
            value={`${chosen.sort}-${chosen.dir}`}
            onChange={(e) => {
              const [sort, dir] = e.target.value.split("-") as [ShownSocial["sort"], ShownSocial["dir"]];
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
        {shown.q || shown.app || shown.network || shown.author ? (
          <AppLink
            app=""
            href={socialHref({ ...shown, q: "", app: "", network: "", author: "" })}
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
