import { and, eq, ne, sql } from "drizzle-orm";
import { record } from "../activity/record";
import { slugFromTitle } from "../blog/address";
import type { Db } from "../db/client";
import { apps } from "../db/schema";
import { keptInStudio } from "../site/storage";
import type { SwitchActor } from "./switches";

export const APP_NAME_MAX = 60;

export type AddAppResult =
  | { ok: true; slug: string; name: string }
  | { ok: false; status: 404 | 409 | 422; code: string; message: string };
type Refusal = Extract<AddAppResult, { ok: false }>;

/**
 * People paste the address of their website as its name. "https://example.com/my-app/" is "My app" and
 * "https://example.com" is "example.com"; any other text stays as it is. Migration 0032 did the same to earlier names.
 */
export function nameFromAddress(typed: string): string {
  const [, host, path = ""] = /^https?:\/\/([^/?#\s]+)([^?#\s]*)\S*$/i.exec(typed) ?? [];
  if (!host) return typed;
  const last = path.split("/").filter(Boolean).at(-1)?.replace(/[-_]+/g, " ").trim();
  return last ? last.charAt(0).toUpperCase() + last.slice(1) : host.replace(/^www\./i, "");
}

const refuse = (message: string): Refusal => ({ ok: false, status: 422, code: "name", message });

/** The name as it is stored, or why it cannot be one. */
function readName(input: unknown): string | Refusal {
  const name = nameFromAddress(typeof input === "string" ? input.trim().replace(/\s+/g, " ") : "");
  if (!name) return refuse("Write the name of the app.");
  return name.length > APP_NAME_MAX
    ? refuse(`The name is ${name.length} characters. At most ${APP_NAME_MAX}.`)
    : name;
}

/** Two apps with one name cannot be told apart in the app switcher. */
async function nameTaken(db: Db, name: string, slug: string): Promise<Refusal | null> {
  const [other] = await db
    .select({ name: apps.name })
    .from(apps)
    .where(and(eq(apps.inSite, true), ne(apps.slug, slug), sql`lower(${apps.name}) = lower(${name})`));
  return other
    ? {
        ok: false,
        status: 409,
        code: "name",
        message: `There is already an app called "${other.name}". Choose another name.`,
      }
    : null;
}

/**
 * Adds an app by hand. Only while posts are kept in the Studio: with GitHub the site's own list says which apps there
 * are, and the next refresh would take this one off it again. Its blog is on, because it is added to be written.
 */
export async function addApp(db: Db, actor: SwitchActor, input: unknown): Promise<AddAppResult> {
  const name = readName(input);
  if (typeof name !== "string") return name;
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
  const taken = await nameTaken(db, name, slug);
  if (taken) return taken;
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

/**
 * Gives an app another name. Its short name stays, because posts, files and the website's requests use it. Only while
 * posts are kept in the Studio: with GitHub the name comes from the site's own list and would be back after a refresh.
 */
export async function renameApp(
  db: Db,
  actor: SwitchActor,
  slug: string,
  input: unknown,
): Promise<AddAppResult> {
  const name = readName(input);
  if (typeof name !== "string") return name;
  if (!(await keptInStudio(db)))
    return {
      ok: false,
      status: 409,
      code: "apps_from_site",
      message: "The names of apps come from your repository while posts are kept on GitHub. Change it there.",
    };
  const taken = await nameTaken(db, name, slug);
  if (taken) return taken;
  const [before] = await db.select().from(apps).where(eq(apps.slug, slug));
  if (!before || before.removedAt || !before.inSite)
    return { ok: false, status: 404, code: "not_found", message: "That app is not in the Studio." };
  if (before.name === name) return { ok: true, slug, name };
  await db.update(apps).set({ name, updatedAt: new Date() }).where(eq(apps.slug, slug));
  await record(db, {
    action: "app.renamed",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    ip: actor.ip ?? null,
    appSlug: slug,
    targetType: "app",
    targetLabel: name,
    details: { from: before.name },
  });
  return { ok: true, slug, name };
}
