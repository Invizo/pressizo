import type { NetworkId } from "@studio/networks/media-limits";
import {
  usualOrder,
  type SocialOrder,
  type SocialSort,
  type SocialTab,
} from "@studio/networks/publishing/tabs";

/** What the list of social posts on screen shows: its tab, its filters and its order. */
export type ShownSocial = SocialOrder & {
  q: string;
  app: string;
  /** A tab; empty for every post. */
  status: SocialTab | "";
  network: NetworkId | "";
  author: string;
};

/** The address of a list. Page one, no filter and the usual order of the tab leave nothing in it. */
export function socialHref(s: ShownSocial, offset = 0): string {
  const query = new URLSearchParams();
  for (const key of ["q", "app", "status", "network", "author"] as const) if (s[key]) query.set(key, s[key]);
  const usual = usualOrder(s.status || null);
  if (s.sort !== usual.sort || s.dir !== usual.dir) {
    query.set("sort", s.sort);
    query.set("dir", s.dir);
  }
  if (offset > 0) query.set("offset", String(offset));
  return query.size > 0 ? `/social-posts?${query}` : "/social-posts";
}

/** Another tab with the same filters, in its own usual order: what is next, or what was last. */
export const tabHref = (shown: ShownSocial, status: ShownSocial["status"]): string =>
  socialHref({ ...shown, status, ...usualOrder(status || null) });

/** The first press on a column puts the latest first, a second one turns it round. */
export const nextOrder = (shown: ShownSocial, sort: SocialSort): SocialOrder => ({
  sort,
  dir: shown.sort === sort && shown.dir === "desc" ? "asc" : "desc",
});
