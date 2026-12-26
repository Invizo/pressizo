import { asc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { apps } from "../db/schema";

export type AppOption = { slug: string; name: string };

/** Apps still on the site, for the app list on an invite. A scoped member sees only their own apps. */
export async function listAppOptions(
  db: Pick<Db, "select">,
  scope: readonly string[] | null,
): Promise<AppOption[]> {
  const rows = await db
    .select({ slug: apps.slug, name: apps.name })
    .from(apps)
    .where(eq(apps.inSite, true))
    .orderBy(asc(apps.name));
  return scope ? rows.filter((a) => scope.includes(a.slug)) : rows;
}
