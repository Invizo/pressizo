import { actorName } from "./actor";
import { describeAction, describeVia } from "./labels";
import { exportActivity, type ActivityFilter, type ActivityRow } from "./query";
import type { Db } from "../db/client";
import type { GuardSession } from "../rbac/authorize";

export const CSV_COLUMNS = [
  "Time (UTC)",
  "Member",
  "Email",
  "Action",
  "Action code",
  "Target",
  "App",
  "IP address",
  "Connected tool",
] as const;

/**
 * One cell, safe to open in a spreadsheet. A cell that would be read as a formula (starts with
 * = + - @, or a tab or carriage return) gets a leading quote; then the usual CSV quoting applies.
 */
export function csvCell(value: string | null | undefined): string {
  let text = value ?? "";
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function activityRowCells(row: ActivityRow): string[] {
  return [
    row.at.toISOString(),
    actorName(row),
    row.actorEmail ?? "",
    describeAction(row.action, row.details),
    row.action,
    row.targetLabel ?? "",
    row.appSlug ?? "",
    row.ip ?? "",
    describeVia(row.details) ?? "",
  ];
}

/** Header and rows, CRLF line ends as RFC 4180 asks. */
export function toCsv(rows: readonly ActivityRow[]): string {
  const lines = [CSV_COLUMNS.map(csvCell), ...rows.map((r) => activityRowCells(r).map(csvCell))];
  return lines.map((cells) => cells.join(",")).join("\r\n") + "\r\n";
}

export async function buildActivityCsv(
  db: Pick<Db, "select">,
  session: GuardSession,
  filter: ActivityFilter,
  timeZone: string,
): Promise<{ csv: string; count: number; truncated: boolean }> {
  const { rows, truncated } = await exportActivity(db, session, filter, timeZone);
  return { csv: toCsv(rows), count: rows.length, truncated };
}

export function csvFileName(filter: ActivityFilter): string {
  const range = [filter.from, filter.to].filter(Boolean).join("-to-");
  return `activity${range ? `-${range}` : ""}.csv`;
}
