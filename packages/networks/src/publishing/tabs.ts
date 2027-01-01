import type { SocialPostRow } from "./posts";

/**
 * The tabs of the list of social posts and the states each one holds. Without imports that run, because the browser
 * reads it too. A post that reached only some of its accounts needs somebody, so it stands under failed.
 */
export const TAB_STATUSES = {
  draft: ["draft"],
  waiting: ["waiting_approval"],
  scheduled: ["queued", "publishing"],
  published: ["published"],
  failed: ["partly_failed", "failed", "missed"],
} as const satisfies Record<string, readonly SocialPostRow["status"][]>;
export type SocialTab = keyof typeof TAB_STATUSES;
export const SOCIAL_TABS = Object.keys(TAB_STATUSES) as SocialTab[];

export const SOCIAL_SORTS = ["date", "updated"] as const;
export type SocialSort = (typeof SOCIAL_SORTS)[number];
export type SocialOrder = { sort: SocialSort; dir: "asc" | "desc" };

/** What goes out next stands first, what went out last stands first, and everything else follows the last change. */
export function usualOrder(tab: SocialTab | null): SocialOrder {
  if (tab === "scheduled" || tab === "waiting") return { sort: "date", dir: "asc" };
  if (tab === "published" || tab === "failed") return { sort: "date", dir: "desc" };
  return { sort: "updated", dir: "desc" };
}
