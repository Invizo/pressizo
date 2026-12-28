import { and, eq, isNull } from "drizzle-orm";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { apps } from "../db/schema";

export type SwitchActor = {
  memberId: string | null;
  email: string | null;
  name: string | null;
  ip?: string | null;
};
export type SwitchChange = { blog?: boolean; social?: boolean; authors?: boolean };
export type SwitchResult =
  | { ok: true; blogEnabled: boolean; socialEnabled: boolean; showAuthors: boolean }
  | { ok: false; status: 400 | 404 | 409; message: string };

const SWITCHES = [
  { key: "blog", column: "blogEnabled", action: "app.blog_toggled" },
  { key: "social", column: "socialEnabled", action: "app.social_toggled" },
  { key: "authors", column: "showAuthors", action: "app.authors_toggled" },
] as const;

const GONE: SwitchResult = {
  ok: false,
  status: 404,
  message: "That app is not in the Studio. Refresh the apps first.",
};

/**
 * Turns the blog, social posting or the author names on or off for one app. The caller has already passed the guard for
 * "workspace.apps" with this app, so an app outside the member's scope never gets here.
 */
export async function setAppSwitch(
  db: Db,
  actor: SwitchActor,
  slug: string,
  change: SwitchChange,
): Promise<SwitchResult> {
  if (SWITCHES.every(({ key }) => change[key] === undefined))
    return { ok: false, status: 400, message: "Choose whether to turn blog or social on or off." };
  const [app] = await db.select().from(apps).where(eq(apps.slug, slug));
  if (!app || app.removedAt) return GONE;
  if (!app.inSite)
    return {
      ok: false,
      status: 409,
      message: `${app.name} is no longer on the site, so it cannot be switched on. Add it back to the site, then refresh.`,
    };
  const changed = SWITCHES.filter(({ key, column }) => (change[key] ?? app[column]) !== app[column]);
  if (changed.length === 0)
    return {
      ok: true,
      blogEnabled: app.blogEnabled,
      socialEnabled: app.socialEnabled,
      showAuthors: app.showAuthors,
    };
  // Only the values that were asked for: writing all back would undo a change to another one made at the same moment.
  const [saved] = await db
    .update(apps)
    .set({
      blogEnabled: change.blog,
      socialEnabled: change.social,
      showAuthors: change.authors,
      updatedAt: new Date(),
    })
    .where(and(eq(apps.slug, slug), isNull(apps.removedAt)))
    .returning({
      blogEnabled: apps.blogEnabled,
      socialEnabled: apps.socialEnabled,
      showAuthors: apps.showAuthors,
    });
  if (!saved) return GONE;
  for (const { key, action } of changed)
    await record(db, {
      action,
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip ?? null,
      appSlug: slug,
      targetType: "app",
      targetLabel: app.name,
      details: { on: change[key] },
    });
  return { ok: true, ...saved };
}
