"use client";

import type { PostStatus } from "@studio/core/blog/list";
import { cn, Input } from "@studio/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useState, useTransition } from "react";
import { blogText as t } from "../../lib/blog-text";
import { filterBox, filterSelect, toolbarLink } from "../toolbar-classes";
import { postsHref, type ShownPosts } from "./post-list-link";

const TABS: (PostStatus | "")[] = ["", ...(Object.keys(t.statuses) as PostStatus[])];
const SORTS = Object.entries(t.sorts);
const TYPING_PAUSE_MS = 300;

/**
 * The status tabs, the search and the filters. Each applies as soon as it changes and lives in the address, so a
 * filtered list can be shared. It is still a GET form: without JavaScript, Enter in the search applies everything.
 */
export function PostFilters({
  apps,
  authors,
  shown,
}: {
  apps: { slug: string; name: string }[];
  authors: string[];
  shown: ShownPosts;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [chosen, choose] = useOptimistic(shown);
  const [typed, setTyped] = useState(shown.q);
  const [seen, setSeen] = useState(shown.q);
  /** Searches on their way to the address. */
  const [sent, setSent] = useState<string[]>([]);
  if (seen !== shown.q) {
    setSeen(shown.q);
    const own = sent.indexOf(shown.q);
    setSent(own < 0 ? [] : sent.slice(own + 1));
    // The address changed by itself, for example with Back: the field follows. After a search of its own, the
    // field may already hold the next letters and keeps them.
    if (own < 0) setTyped(shown.q);
  }

  const go = (patch: Partial<ShownPosts>) =>
    start(() => {
      const next = { ...chosen, q: typed.trim(), ...patch };
      choose(next);
      if (next.q !== shown.q) setSent((list) => [...list, next.q]);
      router.push(postsHref(next), { scroll: false });
    });

  useEffect(() => {
    const q = typed.trim();
    if (q === shown.q) return;
    const timer = setTimeout(() => {
      setSent((list) => [...list, q]);
      start(() => router.replace(postsHref({ ...shown, q }), { scroll: false }));
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed, shown, router]);

  const filtered = Boolean(shown.q || shown.app || shown.author);
  return (
    <div aria-busy={pending}>
      {shown.drafts ? null : (
        <nav aria-label={t.tabsLabel} className="flex gap-1 overflow-x-auto border-b border-border p-2">
          {TABS.map((status) => (
            <Link
              key={status}
              href={postsHref({ ...shown, status })}
              scroll={false}
              aria-current={shown.status === status ? "page" : undefined}
              className={cn(
                "inline-flex min-h-7 shrink-0 items-center whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium no-underline touch:min-h-tap",
                shown.status === status
                  ? "bg-pressed text-text"
                  : "text-text-2 hover:bg-hover hover:text-text",
              )}
            >
              {status ? t.statuses[status] : t.allTab}
            </Link>
          ))}
        </nav>
      )}
      <form
        method="get"
        action={shown.drafts ? "/posts/drafts" : "/posts"}
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          go({});
        }}
        className="flex flex-wrap items-stretch gap-2 p-2"
      >
        {shown.status && !shown.drafts ? <input type="hidden" name="status" value={shown.status} /> : null}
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
        {filtered ? (
          <Link
            href={postsHref({ ...shown, q: "", app: "", author: "" })}
            scroll={false}
            onClick={() => setTyped("")}
            className={toolbarLink}
          >
            {t.clear}
          </Link>
        ) : null}
      </form>
    </div>
  );
}
