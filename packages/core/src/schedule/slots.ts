import { addDays, format } from "date-fns";
import { TZDate, tz } from "@date-fns/tz";

/** Posting times used when an account has none of its own, as HH:MM in the workspace time zone. */
export const DEFAULT_SLOTS: readonly string[] = ["09:00", "12:30", "17:00"];
export const MAX_SLOTS = 12;
export const SLOT_MESSAGES = {
  empty: "Keep at least one posting time.",
  tooMany: `Use at most ${MAX_SLOTS} posting times a day.`,
  bad: (value: string) => `"${value}" is not a time of day. Write it as HH:MM, for example 09:00.`,
} as const;

const SLOT = /^(\d{1,2}):(\d{2})$/;

export type SlotsResult = { ok: true; slots: string[] } | { ok: false; message: string };

/** Valid HH:MM times, zero padded, sorted, no duplicates. */
export function normalizeSlots(input: readonly string[]): SlotsResult {
  const out = new Set<string>();
  for (const raw of input) {
    const m = SLOT.exec(raw.trim());
    const h = m ? Number(m[1]) : NaN;
    const min = m ? Number(m[2]) : NaN;
    if (!m || h > 23 || min > 59) return { ok: false, message: SLOT_MESSAGES.bad(raw) };
    out.add(`${String(h).padStart(2, "0")}:${m[2]}`);
  }
  if (out.size === 0) return { ok: false, message: SLOT_MESSAGES.empty };
  if (out.size > MAX_SLOTS) return { ok: false, message: SLOT_MESSAGES.tooMany };
  return { ok: true, slots: [...out].sort() };
}

/**
 * A slot on a calendar day (YYYY-MM-DD) as a real moment, read as wall clock time in the zone. A time the clock
 * change skips (02:30 when clocks go from 02:00 to 03:00) moves forward by the length of the gap, so the slot
 * still happens that day; a time that happens twice uses the first.
 */
export function slotMoment(day: string, slot: string, zone: string): Date {
  const [y, mo, d] = day.split("-").map(Number) as [number, number, number];
  const [h, mi] = slot.split(":").map(Number) as [number, number];
  return zonedWallToInstant(Date.UTC(y, mo - 1, d, h, mi), zone);
}

const offsetFormats = new Map<string, Intl.DateTimeFormat>();

/** The zone's offset from UTC in milliseconds at an instant, read from Intl only (never from the server's own zone). */
function offsetAt(instant: number, zone: string): number {
  let f = offsetFormats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    offsetFormats.set(zone, f);
  }
  const p = Object.fromEntries(f.formatToParts(instant).map((x) => [x.type, Number(x.value)]));
  const wall = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  return wall - Math.floor(instant / 1000) * 1000;
}

/**
 * A wall-clock time (given as if it were UTC) in a zone, as an instant. A time that happens twice uses the first;
 * a time the clock skips moves forward by the length of the gap. The server's own time zone plays no part.
 */
function zonedWallToInstant(wallAsUtc: number, zone: string): Date {
  const DAY = 86_400_000;
  const before = offsetAt(wallAsUtc - DAY, zone);
  const after = offsetAt(wallAsUtc + DAY, zone);
  const valid = [...new Set([before, after])]
    .map((off) => wallAsUtc - off)
    .filter((t) => offsetAt(t, zone) === wallAsUtc - t);
  if (valid.length > 0) return new Date(Math.min(...valid));
  return new Date(wallAsUtc - before);
}

/** The moments of a day's slots in time order. */
export const slotsOnDay = (day: string, slots: readonly string[], zone: string): Date[] =>
  [...slots]
    .sort()
    .map((s) => slotMoment(day, s, zone))
    .sort((a, b) => a.getTime() - b.getTime());

export const dayIn = (moment: Date, zone: string): string => format(moment, "yyyy-MM-dd", { in: tz(zone) });

export type FreeSlotInput = {
  now: Date;
  /** Earliest moment to consider (a day chosen in the calendar); never earlier than now. */
  from?: Date;
  slots: readonly string[];
  zone: string;
  /** Moments already held by other queued posts of the account(s). */
  taken: readonly Date[];
  horizonDays?: number;
};

/** The first slot after now (and after `from`) that no other post holds, or null within the horizon (default 90 days, today counted). */
export function nextFreeSlot(input: FreeSlotInput): Date | null {
  const earliest = Math.max(input.now.getTime(), input.from?.getTime() ?? 0);
  const held = new Set(input.taken.map((t) => t.getTime()));
  const horizon = input.horizonDays ?? 90;
  let cursor = new TZDate(earliest, input.zone);
  for (let i = 0; i < horizon; i++) {
    for (const moment of slotsOnDay(format(cursor, "yyyy-MM-dd"), input.slots, input.zone))
      if (moment.getTime() > earliest && !held.has(moment.getTime())) return moment;
    cursor = addDays(cursor, 1) as TZDate;
  }
  return null;
}

/**
 * The first slot of one calendar day (YYYY-MM-DD in the zone) that is still ahead of `now` and that no other
 * post holds, or null when the day has passed or every slot is taken. The calendar uses it to prefill a new post.
 */
export function firstFreeSlotOnDay(input: {
  now: Date;
  day: string;
  slots: readonly string[];
  zone: string;
  taken: readonly Date[];
}): Date | null {
  const held = new Set(input.taken.map((t) => t.getTime()));
  return (
    slotsOnDay(input.day, input.slots, input.zone).find(
      (m) => m.getTime() > input.now.getTime() && !held.has(m.getTime()),
    ) ?? null
  );
}
