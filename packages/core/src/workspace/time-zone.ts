import { eq } from "drizzle-orm";
import { record } from "../activity/record";
import { isTimeZone } from "../config";
import type { Db } from "../db/client";
import { settings } from "../db/schema";

/**
 * The time zone every posting time is read and shown in. An Owner chooses it in Settings. WORKSPACE_TIME_ZONE on the
 * server is only what a Studio starts with.
 */

const KEY = "workspace.time_zone";

export type WorkspaceZone = {
  zone: string;
  /** False while nobody has said which zone it is. Times are then shown in UTC, and no post can be given one. */
  chosen: boolean;
};

export async function readTimeZone(
  db: Pick<Db, "select">,
  start: string | undefined,
): Promise<WorkspaceZone> {
  const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, KEY));
  const zone = typeof row?.value === "string" && isTimeZone(row.value) ? row.value : start;
  return zone ? { zone, chosen: true } : { zone: "UTC", chosen: false };
}

/** What every action that gives a post a time answers until then: a guessed zone would send it at the wrong hour. */
export const ZONE_NOT_CHOSEN = {
  status: 409,
  code: "time_zone_not_chosen",
  message:
    "The Studio does not know its time zone yet, so nothing can be scheduled. An Owner can choose it in Settings.",
} as const;

export type TimeZoneResult = { ok: true; zone: string } | { ok: false; status: 400; message: string };

/** The caller has checked "workspace.setup". Posts that have a time already keep their moment. */
export async function setTimeZone(
  db: Db,
  actor: { memberId: string; email: string; name: string; ip: string | null },
  value: unknown,
  start: string | undefined,
): Promise<TimeZoneResult> {
  if (typeof value !== "string" || !isTimeZone(value))
    return { ok: false, status: 400, message: "Choose a time zone from the list." };
  await db.transaction(async (tx) => {
    const before = await readTimeZone(tx, start);
    const row = { value, updatedBy: actor.memberId, updatedAt: new Date() };
    await tx
      .insert(settings)
      .values({ key: KEY, ...row })
      .onConflictDoUpdate({ target: settings.key, set: row });
    if (before.chosen && before.zone === value) return;
    await record(tx, {
      action: "workspace.time_zone_changed",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip,
      details: { before: before.chosen ? before.zone : null, after: value },
    });
  });
  return { ok: true, zone: value };
}

export type TimeZoneGroup = { region: string; zones: { value: string; label: string }[] };

/** Places the runtime still lists under an older name, and their name today. A zone under either name is the same. */
const NAMES_TODAY = new Map([
  ["Asmera", "Asmara"],
  ["Calcutta", "Kolkata"],
  ["Enderbury", "Kanton"],
  ["Faeroe", "Faroe"],
  ["Godthab", "Nuuk"],
  ["Katmandu", "Kathmandu"],
  ["Kiev", "Kyiv"],
  ["Ponape", "Pohnpei"],
  ["Rangoon", "Yangon"],
  ["Saigon", "Ho_Chi_Minh"],
  ["Truk", "Chuuk"],
]);
const today = (value: string) => value.replace(/[^/]+$/, (place) => NAMES_TODAY.get(place) ?? place);

/**
 * Every zone for a list to choose from, by part of the world: "Dhaka (UTC+6)". `current` is always in it, under the
 * name it is stored with; another name of the same zone is then left out.
 */
export function timeZoneGroups(current: string, now: Date = new Date()): TimeZoneGroup[] {
  const groups = new Map<string, TimeZoneGroup>();
  const others = Intl.supportedValuesOf("timeZone").filter((value) => today(value) !== today(current));
  for (const value of [...new Set([...others, current, "UTC"])].sort()) {
    const [region, ...place] = today(value).split("/");
    const name = place.length > 0 ? region! : "Other";
    const offset = new Intl.DateTimeFormat("en", { timeZone: value, timeZoneName: "shortOffset" })
      .formatToParts(now)
      .find((part) => part.type === "timeZoneName")!
      .value.replace("GMT", "UTC");
    const label = place.join(", ").replaceAll("_", " ") || value;
    const group = groups.get(name) ?? { region: name, zones: [] };
    group.zones.push({ value, label: value === "UTC" ? value : `${label} (${offset})` });
    groups.set(name, group);
  }
  for (const { zones } of groups.values()) zones.sort((a, b) => a.label.localeCompare(b.label, "en"));
  return [...groups.values()];
}
