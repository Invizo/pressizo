import type { PostSort, PostStatus, SortDirection } from "@studio/core/blog/list";

/** What the Posts list on screen shows: its tab, its filters and its order. */
export type ShownPosts = {
  q: string;
  app: string;
  status: PostStatus | "";
  author: string;
  sort: PostSort;
  dir: SortDirection;
  /** The Drafts page: its own address, always with status "hidden", which the address then leaves out. */
  drafts?: boolean;
};

export const DEFAULT_ORDER = { sort: "updated", dir: "desc" } as const;

/** The address of a list. Page one, no filter and the usual order leave nothing in it. */
export function postsHref(s: ShownPosts, offset = 0): string {
  const query = new URLSearchParams();
  if (s.q) query.set("q", s.q);
  if (s.app) query.set("app", s.app);
  if (s.status && !s.drafts) query.set("status", s.status);
  if (s.author) query.set("author", s.author);
  if (s.sort !== DEFAULT_ORDER.sort || s.dir !== DEFAULT_ORDER.dir) {
    query.set("sort", s.sort);
    query.set("dir", s.dir);
  }
  if (offset > 0) query.set("offset", String(offset));
  const text = query.toString();
  const page = s.drafts ? "/posts/drafts" : "/posts";
  return text ? `${page}?${text}` : page;
}

/** The first press on a column: words from A, moments from the latest. A second press turns it round. */
export function nextOrder(shown: ShownPosts, sort: PostSort): Pick<ShownPosts, "sort" | "dir"> {
  if (shown.sort === sort) return { sort, dir: shown.dir === "asc" ? "desc" : "asc" };
  return { sort, dir: sort === "title" ? "asc" : "desc" };
}
