import { jsonResponse } from "@studio/core/auth/http";
import { cancelPending } from "@studio/networks/accounts/connect";
import { accountDeps, browserSession } from "../../../../../lib/accounts";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Throws away a selection the member decided not to finish. Nothing was stored as an account. */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.accounts");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  await cancelPending(await accountDeps(), id, browserSession(guard.session));
  return jsonResponse(200, { ok: true });
}
