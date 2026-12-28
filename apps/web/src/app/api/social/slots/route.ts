import { jsonResponse } from "@studio/core/auth/http";
import { parseDay } from "@studio/core/calendar/days";
import { listAccounts } from "@studio/networks/accounts/accounts";
import { postingTimes } from "@studio/networks/schedule/slots";
import { guardRequest } from "../../../../lib/guard";
import { publishDeps } from "../../../../lib/publishing";
import { refusedWithoutZone, timeZone } from "../../../../lib/time-zone";

export const dynamic = "force-dynamic";

/**
 * ?accounts=a,b&from=2027-01-11&post=id. The posting times of the chosen accounts for seven days, each free, taken or
 * past, and the next free one. Needs "social.draft"; accounts outside the member's apps are left out. A taken time
 * names the networks and not the post, which may belong to other apps.
 */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "social.draft");
  if (!guard.ok) return guard.response;
  const noZone = await refusedWithoutZone();
  if (noZone) return noZone;
  const query = new URL(request.url).searchParams;
  const asked = (query.get("accounts") ?? "").split(",");
  const { accounts } = await publishDeps();
  const mine = await listAccounts(accounts, guard.session.member.appScope);
  return jsonResponse(
    200,
    await postingTimes(
      accounts,
      mine.filter((a) => asked.includes(a.id)).map((a) => a.id),
      await timeZone(),
      { from: parseDay(query.get("from")) ?? undefined, exceptPostId: query.get("post") ?? undefined },
    ),
  );
}
