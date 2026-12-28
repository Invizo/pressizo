import { addressFollowsTitle } from "@studio/core/blog/address";
import type { Problem } from "@studio/core/blog/checks";
import type { PostFields } from "@studio/core/blog/draft";
import type { PostSite } from "@studio/core/blog/sites";
import { postUrl, type SiteView } from "@studio/core/site/profile";

/** A website a post can be on, with the words that were set up for it. */
export type Website = {
  slug: string;
  name: string;
  categories: string[];
  tags: string[];
  /** Its blog is switched off, so the post can neither be put on it nor taken off it. */
  blogOff?: boolean;
};

export type SiteFields = Omit<PostSite, "app">;

/** Where the post will be on a website. The Studio knows the whole address only of a site that was set up with one. */
export const linkOf = (
  site: Pick<SiteView, "siteUrl" | "postUrl"> | null,
  app: string,
  slug: string,
): string => (site?.siteUrl ? postUrl(site, app, slug) : `.../${slug}`);

const byApp = (a: PostSite, b: PostSite) => (a.app < b.app ? -1 : a.app > b.app ? 1 : 0);

const place = (sites: readonly PostSite[], site: PostSite): PostSite[] =>
  [...sites.filter((s) => s.app !== site.app), site].sort(byApp);

/** Starts another website with the post's own address and date, and those of its words that this website has too. */
export function firstOn(fields: PostFields, website: Website): PostSite {
  return {
    app: website.slug,
    slug: fields.slug,
    category: website.categories.includes(fields.category) ? fields.category : "",
    tags: fields.tags.filter((t) => website.tags.includes(t)),
    date: fields.date,
  };
}

export const withSite = (fields: PostFields, site: PostSite): PostFields => ({
  ...fields,
  sites: place(fields.sites, site),
});

export const withoutSite = (fields: PostFields, app: string): PostFields => ({
  ...fields,
  sites: fields.sites.filter((s) => s.app !== app),
});

/** Another main website. When the post is on it already the two change places, each with its own address and words. */
export function withMain(fields: PostFields, from: string, to: string): PostFields {
  const chosen = fields.sites.find((s) => s.app === to);
  if (!chosen) return fields;
  const { app, ...main } = chosen;
  const old = {
    app: from,
    slug: fields.slug,
    category: fields.category,
    tags: fields.tags,
    date: fields.date,
  };
  return { ...withoutSite(fields, app), ...main, sites: place(withoutSite(fields, app).sites, old) };
}

/** The addresses that came from the title go on following it; one the member wrote stays. */
export function withTitle(fields: PostFields, title: string, address: string): PostFields {
  const follow = (slug: string) => (addressFollowsTitle(slug, fields.title) ? address : slug);
  return {
    ...fields,
    title,
    slug: follow(fields.slug),
    sites: fields.sites.map((s) => ({ ...s, slug: follow(s.slug) })),
  };
}

/** Replaces the taken addresses that came from the title. The same object when there is nothing to replace. */
export function withFreeAddresses(
  now: PostFields,
  sent: PostFields,
  problems: readonly Problem[],
): PostFields {
  let next = now;
  const mine = (slug: string, before: string | undefined) =>
    slug === before && addressFollowsTitle(slug, now.title);
  for (const { code, app, suggestion } of problems) {
    if (code !== "slug_taken" || !suggestion) continue;
    if (app === undefined) {
      if (mine(next.slug, sent.slug)) next = { ...next, slug: suggestion };
      continue;
    }
    const site = next.sites.find((s) => s.app === app);
    if (site && mine(site.slug, sent.sites.find((s) => s.app === app)?.slug))
      next = withSite(next, { ...site, slug: suggestion });
  }
  return next;
}

/** The category for another website: the post's own when that website has it too, else the one it had there before. */
export const categoryOn = (website: Website | undefined, category: string, before = ""): string =>
  !website || website.categories.includes(category) ? category : before;
