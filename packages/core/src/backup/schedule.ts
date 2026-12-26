import { CronExpressionParser } from "cron-parser";

/** The names Coolify accepts in place of a cron expression. */
export const NAMED_FREQUENCIES: Record<string, string> = {
  every_minute: "* * * * *",
  hourly: "0 * * * *",
  daily: "0 0 * * *",
  weekly: "0 0 * * 0",
  monthly: "0 0 1 * *",
  yearly: "0 0 1 1 *",
};

const cronOf = (frequency: string) => NAMED_FREQUENCIES[frequency] ?? frequency;

/** The text as it is stored, or null when it is neither one of the names nor a cron expression with five fields. */
export function parseFrequency(text: string): string | null {
  const value = text.trim().replace(/\s+/g, " ");
  const fields = cronOf(value).split(" ");
  // The parser also reads six fields (seconds) and H, a minute it picks by chance.
  if (fields.length !== 5 || fields.some((f) => /H/i.test(f.replace(/thu/gi, "")))) return null;
  try {
    CronExpressionParser.parse(fields.join(" ")).next();
    return value;
  } catch {
    return null;
  }
}

/**
 * The first moment after `after` in the clock of the zone. Always asked forwards: asked for the previous moment, the
 * parser leaves out the night the clocks go forward.
 */
export function nextRun(frequency: string, after: Date, zone: string): Date {
  return CronExpressionParser.parse(cronOf(frequency), { currentDate: after, tz: zone }).next().toDate();
}

/** A daily moment given in UTC, as a cron expression in the clock the zone has on that day. */
export function dailyInZone(utcHour: number, utcMinute: number, zone: string, on: Date): string {
  const at = new Date(Date.UTC(on.getUTCFullYear(), on.getUTCMonth(), on.getUTCDate(), utcHour, utcMinute));
  const [hour, minute] = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(at)
    .split(":");
  return `${Number(minute)} ${Number(hour)} * * *`;
}
