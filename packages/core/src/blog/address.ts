/** "Sync stock levels" becomes "sync-stock-levels". Empty when the title has no latin letters or digits. */
export function slugFromTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");
}

/** The address a post gets from its title; "post" while the title gives none. */
export const addressFromTitle = (title: string): string => slugFromTitle(title) || "post";

/** Whether `slug` still is what the title gave (or its numbered form, "sync-stock-2"), so it may change with the title. */
export function addressFollowsTitle(slug: string, title: string): boolean {
  const base = addressFromTitle(title);
  if (!slug || slug === base) return true;
  return /^(.*)-\d+$/.exec(slug)?.[1] === base.slice(0, 60);
}
