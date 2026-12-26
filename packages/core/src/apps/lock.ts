import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { apps } from "../db/schema";

/** Those of these apps that are in the Studio. One that was removed counts as not there. */
export async function knownApps(db: Pick<Db, "select">, slugs: readonly string[]): Promise<string[]> {
  if (slugs.length === 0) return [];
  const rows = await db
    .select({ slug: apps.slug })
    .from(apps)
    .where(and(inArray(apps.slug, [...slugs]), isNull(apps.removedAt)));
  return rows.map((r) => r.slug);
}

/**
 * Holds an app for the rest of a transaction that creates something for it, so nobody can remove the app in between.
 * False when there is no such app, or it was removed.
 */
export async function lockApp(tx: Pick<Db, "select">, slug: string): Promise<boolean> {
  const [row] = await tx
    .select({ slug: apps.slug })
    .from(apps)
    .where(and(eq(apps.slug, slug), isNull(apps.removedAt)))
    .for("share");
  return !!row;
}
