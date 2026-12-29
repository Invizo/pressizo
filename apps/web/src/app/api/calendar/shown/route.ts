import { jsonResponse } from "@studio/core/auth/http";
import { CALENDAR_PERMISSIONS } from "@studio/core/calendar/access";
import { isCalendarExtra, showInMyCalendar } from "@studio/core/calendar/extras";
import { db } from "@studio/core/db/client";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Body: { kind: "rows", on: boolean }. What stands beside the posts in the member's own Calendar, for them alone. */
export async function PUT(request: Request): Promise<Response> {
  const guard = await guardRequest(request, CALENDAR_PERMISSIONS);
  if (!guard.ok) return guard.response;
  const { kind, on } = await readJsonBody(request);
  if (!isCalendarExtra(kind) || typeof on !== "boolean")
    return jsonResponse(400, { error: "invalid_input", message: "Reload the page and try again." });
  await showInMyCalendar(db(), guard.session, kind, on);
  return jsonResponse(200, { ok: true });
}
