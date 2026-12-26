import { jsonResponse } from "@studio/core/auth/http";
import { listAccounts } from "@studio/networks/accounts/accounts";
import { accountDeps, accountScope } from "../../../lib/accounts";
import { guardRequest } from "../../../lib/guard";

export const dynamic = "force-dynamic";

/** The accounts this member may see: every account for a member who works on all apps, else those linked to their apps. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "social.accounts");
  if (!guard.ok) return guard.response;
  return jsonResponse(200, {
    accounts: await listAccounts(await accountDeps(), accountScope(guard.session)),
  });
}
