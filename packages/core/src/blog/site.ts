import { siteHost, type SiteProfile } from "../site/profile";

type Site = Pick<SiteProfile, "siteUrl" | "siteBranch" | "inStudio">;

/** What the site is called in a text: its address without https. */
export const siteName = (site: Pick<Site, "siteUrl"> | null): string =>
  site?.siteUrl ? siteHost(site) : "your site";

/**
 * Whether a commit on the connected branch reaches the site. Without a repository or a site that is set up (null)
 * nothing says otherwise.
 */
export const reachesSite = (site: Site | null, branch: string | null): boolean =>
  branch === null || site === null || branch === site.siteBranch;

/** With posts kept in the Studio nothing is committed and no site is deployed. A website asks for the posts itself. */
const KEPT_HERE = "Posts are kept in this Studio.";

/** What follows after a post is made visible: the commit alone does not put it on the site. */
export const goesLive = (site: Site | null, branch: string | null): string =>
  site?.inStudio
    ? `${KEPT_HERE} A website that has a key for this app can show it.`
    : reachesSite(site, branch)
      ? `It goes live on ${siteName(site)} after the next site deploy.`
      : `The Studio saves to the branch "${branch}", not to "${site!.siteBranch}", so it does not go live on ${siteName(site)}.`;

/** The same after a post is hidden. */
export const leavesSite = (site: Site | null, branch: string | null): string =>
  site?.inStudio
    ? `${KEPT_HERE} A website that has a key for this app no longer gets it.`
    : reachesSite(site, branch)
      ? `It leaves ${siteName(site)} after the next site deploy.`
      : `The Studio saves to the branch "${branch}", not to "${site!.siteBranch}", so ${siteName(site)} does not change.`;

/** The line that says whether the site shows a post, as it stands in the post's file: `draft: false`. */
export function visibilityLine(site: Pick<SiteProfile, "fields">, visible: boolean): string {
  const { field, visibleWhen } = site.fields.visibility;
  return `${field}: ${String(visible ? visibleWhen : !visibleWhen)}`;
}
