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
export type SwitchResult =
  | { ok: true; blogEnabled: boolean; socialEnabled: boolean }
  | { ok: false; status: 400 | 404 | 409; message: string };

const GONE: SwitchResult = {
  ok: false,
  status: 404,
  message: "That app is not in the Studio. Refresh the apps first.",
};

/**
 * Turns blog or social on or off for one app. The caller has already passed the guard for
 * "workspace.apps" with this app, so an app outside the member's scope never gets here.
 */
export async function setAppSwitch(
  db: Db,
  actor: SwitchActor,
  slug: string,
  change: { blog?: boolean; social?: boolean },
): Promise<SwitchResult> {
  if (change.blog === undefined && change.social === undefined)
    return { ok: false, status: 400, message: "Choose whether to turn blog or social on or off." };
  const [app] = await db.select().from(apps).where(eq(apps.slug, slug));
  if (!app || app.removedAt) return GONE;
  if (!app.inSite)
    return {
      ok: false,
      status: 409,
      message: `${app.name} is no longer on the site, so it cannot be switched on. Add it back to the site, then refresh.`,
    };
  const next = {
    blogEnabled: change.blog ?? app.blogEnabled,
    socialEnabled: change.social ?? app.socialEnabled,
  };
  const who = {
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    ip: actor.ip ?? null,
  };
  if (next.blogEnabled !== app.blogEnabled || next.socialEnabled !== app.socialEnabled) {
    // Only the value that was asked for: writing both back would undo a change to the other one made at the same moment.
    const [saved] = await db
      .update(apps)
      .set({ blogEnabled: change.blog, socialEnabled: change.social, updatedAt: new Date() })
      .where(and(eq(apps.slug, slug), isNull(apps.removedAt)))
      .returning({ blogEnabled: apps.blogEnabled, socialEnabled: apps.socialEnabled });
    if (!saved) return GONE;
    if (next.blogEnabled !== app.blogEnabled)
      await record(db, {
        action: "app.blog_toggled",
        ...who,
        appSlug: slug,
        targetType: "app",
        targetLabel: app.name,
        details: { on: next.blogEnabled },
      });
    if (next.socialEnabled !== app.socialEnabled)
      await record(db, {
        action: "app.social_toggled",
        ...who,
        appSlug: slug,
        targetType: "app",
        targetLabel: app.name,
        details: { on: next.socialEnabled },
      });
    return { ok: true, ...saved };
  }
  return { ok: true, ...next };
}
