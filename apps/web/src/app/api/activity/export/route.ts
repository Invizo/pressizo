import { buildActivityCsv, csvFileName } from "@studio/core/activity/csv";
import { parseActivityParams } from "@studio/core/activity/query";
import { record } from "@studio/core/activity/record";
import { clientIp } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { authDeps } from "../../../../lib/auth";
import { guardRequest } from "../../../../lib/guard";
import { timeZone } from "../../../../lib/time-zone";

export const dynamic = "force-dynamic";

/** The entries the Activity page shows for the same filter, as a CSV file. Reading the log is the permission; the download is logged. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.activity");
  if (!guard.ok) return guard.response;
  const { filter } = parseActivityParams(new URL(request.url).searchParams);
  const { csv, count, truncated } = await buildActivityCsv(db(), guard.session, filter, await timeZone());
  await record(db(), {
    action: "activity.exported",
    memberId: guard.session.member.id,
    actorEmail: guard.session.member.email,
    actorName: guard.session.member.name,
    targetType: "activity_log",
    targetLabel: csvFileName(filter),
    ip: clientIp(request.headers, authDeps().trustProxy),
    details: { filter, entries: count },
  });
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${csvFileName(filter)}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...(truncated ? { "x-export-truncated": "true" } : {}),
    },
  });
}
