import { eq } from "drizzle-orm";
import { record } from "../activity/record";
import { slugFromTitle } from "../blog/address";
import type { Db } from "../db/client";
import { apps } from "../db/schema";
import { keptInStudio } from "../site/storage";
import type { SwitchActor } from "./switches";

export const APP_NAME_MAX = 60;

export type AddAppResult =
  { ok: true; slug: string; name: string } | { ok: false; status: 409 | 422; code: string; message: string };

/**
 * Adds an app by hand. Only while posts are kept in the Studio: with GitHub the site's own list says which apps there
 * are, and the next refresh would take this one off it again. Its blog is on, because it is added to be written.
 */
export async function addApp(db: Db, actor: SwitchActor, input: unknown): Promise<AddAppResult> {
  const name = typeof input === "string" ? input.trim().replace(/\s+/g, " ") : "";
  const refuse = (message: string): AddAppResult => ({ ok: false, status: 422, code: "name", message });
  if (!name) return refuse("Write the name of the app.");
  if (name.length > APP_NAME_MAX)
    return refuse(`The name is ${name.length} characters. At most ${APP_NAME_MAX}.`);
  const slug = slugFromTitle(name);
  if (!slug)
    return refuse(
      "The name needs at least one letter from a to z or a digit. The app's address is made from it.",
    );
  if (!(await keptInStudio(db)))
    return {
      ok: false,
      status: 409,
      code: "apps_from_site",
      message:
        "Apps come from your repository while posts are kept on GitHub. Add it to the site, then refresh.",
    };
  const [row] = await db
    .insert(apps)
    .values({ slug, name, blogEnabled: true })
    // An app that was removed, or gone from the site, comes back; one that is there stays as it is.
    .onConflictDoUpdate({
      target: apps.slug,
      set: { name, inSite: true, removedAt: null, blogEnabled: true, updatedAt: new Date() },
      setWhere: eq(apps.inSite, false),
    })
    .returning({ slug: apps.slug });
  if (!row)
    return {
      ok: false,
      status: 409,
      code: "name",
      message: `There is already an app with the address "${slug}". Choose another name.`,
    };
  await record(db, {
    action: "app.added",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    ip: actor.ip ?? null,
    appSlug: slug,
    targetType: "app",
    targetLabel: name,
  });
  return { ok: true, slug, name };
}
