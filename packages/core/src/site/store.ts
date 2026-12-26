import { inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { settings } from "../db/schema";
import type { SiteProfile } from "./profile";
import { POST_STORAGE_KEY, readStorage, STUDIO_SITE } from "./storage";

const KEY = "site.profile";

/** The address the server's settings fix, which wins over the one in the setup. */
export function fixedSiteUrl(env: string | undefined = process.env.BLOG_BASE_URL): string | null {
  const value = env?.trim().replace(/\/+$/, "");
  return value ? value : null;
}

/**
 * The setup of the connected site, or null while nobody has set it up. With posts kept in the Studio there always is
 * one: the setup from before, or the Studio's own.
 */
export async function getSiteProfile(
  db: Pick<Db, "select">,
  env: string | undefined = process.env.BLOG_BASE_URL,
): Promise<SiteProfile | null> {
  const rows = await db
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(inArray(settings.key, [KEY, POST_STORAGE_KEY]));
  const valueOf = (key: string) => rows.find((r) => r.key === key)?.value;
  const inStudio = readStorage(valueOf(POST_STORAGE_KEY)) === "studio";
  const stored = (valueOf(KEY) as SiteProfile | undefined) ?? (inStudio ? STUDIO_SITE : null);
  if (!stored) return null;
  return {
    ...stored,
    siteUrl: fixedSiteUrl(env) ?? stored.siteUrl,
    ...(inStudio ? { inStudio: true as const } : {}),
  };
}

/** Stores a setup that `readProfile` accepted. */
export async function storeSiteProfile(
  db: Pick<Db, "insert">,
  profile: SiteProfile,
  memberId: string | null,
): Promise<void> {
  await db
    .insert(settings)
    .values({ key: KEY, value: profile, updatedBy: memberId })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: profile, updatedBy: memberId, updatedAt: new Date() },
    });
}

/** What every action that needs the site answers while it is not set up. */
export const SITE_NOT_SET_UP = {
  ok: false,
  status: 409,
  code: "site_not_set_up",
  message:
    "The Studio does not know yet how your site keeps its posts. Set up the site on Integrations first.",
} as const;
