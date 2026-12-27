import { apps, posts, postSites } from "@studio/core/db/schema";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { inAppScope } from "@studio/core/rbac/authorize";
import { and, eq, isNull } from "drizzle-orm";
import { matchPostUrl } from "@studio/core/site/profile";
import { getSiteProfile } from "@studio/core/site/store";
import type { PublishDeps } from "../publishing/types";
import { requireAnalytics } from "./access";
import type { Period } from "./numbers";

export type CloudflareSettings = { token: string; accountId: string; siteTag: string; apiUrl: string };

/** The names Home shows when blog traffic is not connected. */
export const CLOUDFLARE_SETTING_NAMES = [
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_WEB_ANALYTICS_SITE_TAG",
] as const;

type Env = Partial<
  Record<(typeof CLOUDFLARE_SETTING_NAMES)[number] | "CLOUDFLARE_API_URL", string | undefined | null>
>;

/** All three settings, or null. The URL defaults to Cloudflare's API. */
export function cloudflareSettingsFrom(env: Env): CloudflareSettings | null {
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_WEB_ANALYTICS_SITE_TAG)
    return null;
  return {
    token: env.CLOUDFLARE_API_TOKEN,
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    siteTag: env.CLOUDFLARE_WEB_ANALYTICS_SITE_TAG,
    apiUrl: env.CLOUDFLARE_API_URL || "https://api.cloudflare.com",
  };
}

export const missingCloudflareSettings = (env: Env): string[] =>
  CLOUDFLARE_SETTING_NAMES.filter((n) => !env[n]);

export type BlogTraffic =
  | { state: "not_connected"; missing: string[] }
  | { state: "error"; message: string }
  | {
      state: "ok";
      days: Period;
      perApp: { app: string; name: string; pageViews: number; visits: number }[];
      topPosts: { app: string; title: string; path: string; pageViews: number }[];
      /** When Cloudflare was last asked; up to an hour old because of the cache. */
      updatedAt: Date;
    };

/**
 * Web Analytics (real user monitoring) page loads for one site, grouped by path. `count` is page views and
 * `sum.visits` is visits. Cloudflare may sample large sites, so figures are estimates there.
 */
export const TRAFFIC_QUERY = `query BlogTraffic($accountTag: string!, $siteTag: string!, $start: Time!, $end: Time!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      rumPageloadEventsAdaptiveGroups(
        limit: 5000
        filter: { siteTag: $siteTag, datetime_geq: $start, datetime_lt: $end }
        orderBy: [count_DESC]
      ) {
        count
        sum { visits }
        dimensions { requestPath }
      }
    }
  }
}`;

export const TRAFFIC_CACHE_MS = 3_600_000;
type Row = { path: string; pageViews: number; visits: number };
const cache = new Map<string, { at: Date; rows: Row[] }>();
export const resetTrafficCache = () => cache.clear();

async function fetchRows(
  settings: CloudflareSettings,
  days: Period,
  now: Date,
  fetchFn: typeof fetch,
): Promise<Row[]> {
  const res = await fetchFn(`${settings.apiUrl.replace(/\/$/, "")}/client/v4/graphql`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${settings.token}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      query: TRAFFIC_QUERY,
      variables: {
        accountTag: settings.accountId,
        siteTag: settings.siteTag,
        start: new Date(now.getTime() - days * 86_400_000).toISOString(),
        end: now.toISOString(),
      },
    }),
  });
  const body = (await res.json().catch(() => null)) as {
    data?: {
      viewer?: {
        accounts?: {
          rumPageloadEventsAdaptiveGroups?: {
            count: number;
            sum?: { visits?: number };
            dimensions: { requestPath: string };
          }[];
        }[];
      };
    };
    errors?: { message?: string }[];
  } | null;
  if (!res.ok || body?.errors?.length)
    throw new Error(
      `Cloudflare answered ${res.status}${body?.errors?.[0]?.message ? `: ${body.errors[0].message}` : ""}`,
    );
  const groups = body?.data?.viewer?.accounts?.[0]?.rumPageloadEventsAdaptiveGroups ?? [];
  return groups.map((g) => ({
    path: g.dimensions.requestPath,
    pageViews: g.count,
    visits: g.sum?.visits ?? 0,
  }));
}

/**
 * Page views and visits for each app's blog (the addresses in the site's setup) and its most viewed posts. One
 * Cloudflare request per period covers every app and is kept for an hour; the member's app scope is applied
 * after the cache, so one member's view never leaks into another's.
 */
export async function blogTraffic(
  deps: PublishDeps,
  session: GuardSession,
  options: { days: Period; settings: CloudflareSettings | null; fetch?: typeof fetch; now?: Date },
): Promise<BlogTraffic> {
  requireAnalytics(session);
  const { settings, days } = options;
  if (!settings) return { state: "not_connected", missing: [...CLOUDFLARE_SETTING_NAMES] };
  const now = options.now ?? (deps.accounts.now ? deps.accounts.now() : new Date());
  const key = `${settings.accountId}:${settings.siteTag}:${days}`;
  let hit = cache.get(key);
  if (!hit || now.getTime() - hit.at.getTime() >= TRAFFIC_CACHE_MS || now < hit.at) {
    try {
      hit = { at: now, rows: await fetchRows(settings, days, now, options.fetch ?? fetch) };
      cache.set(key, hit);
    } catch (error) {
      return {
        state: "error",
        message:
          error instanceof Error
            ? error.message.replace(settings.token, "[token]")
            : "Cloudflare could not be reached",
      };
    }
  }
  const db = deps.media.db;
  const appRows = await db
    .select({ slug: apps.slug, name: apps.name })
    .from(apps)
    .where(eq(apps.blogEnabled, true));
  const mine = appRows.filter((a) => inAppScope(session, a.slug));
  const live = and(isNull(posts.deletedAt), eq(posts.status, "visible"));
  const titles = new Map(
    [
      ...(await db
        .select({ app: posts.appSlug, slug: posts.slug, title: posts.title })
        .from(posts)
        .where(live)),
      ...(await db
        .select({ app: postSites.appSlug, slug: postSites.slug, title: posts.title })
        .from(postSites)
        .innerJoin(posts, eq(posts.id, postSites.postId))
        .where(live)),
    ].map((p) => [`${p.app}/${p.slug}`, p.title || p.slug]),
  );
  const perApp = new Map(mine.map((a) => [a.slug, { app: a.slug, name: a.name, pageViews: 0, visits: 0 }]));
  const site = await getSiteProfile(db);
  // With posts right at the root (/hello/) every other page of the site looks like one, so only known posts count.
  const onlyKnown = site !== null && !/\w/.test(site.postUrl.replace(/\{\w+\}/g, ""));
  const topPosts: { app: string; title: string; path: string; pageViews: number }[] = [];
  for (const row of hit.rows) {
    const page = site && matchPostUrl(site, row.path);
    if (!page) continue;
    const entry = perApp.get(page.app);
    const title = page.slug === null ? undefined : titles.get(`${page.app}/${page.slug}`);
    if (!entry || (onlyKnown && title === undefined)) continue;
    entry.pageViews += row.pageViews;
    entry.visits += row.visits;
    if (page.slug !== null)
      topPosts.push({
        app: page.app,
        title: title ?? page.slug,
        path: row.path,
        pageViews: row.pageViews,
      });
  }
  return {
    state: "ok",
    days,
    perApp: [...perApp.values()]
      .filter((a) => a.pageViews > 0 || a.visits > 0)
      .sort((a, b) => a.name.localeCompare(b.name)),
    topPosts: topPosts.sort((a, b) => b.pageViews - a.pageViews).slice(0, 5),
    updatedAt: hit.at,
  };
}
