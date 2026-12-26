import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { changeLinks } from "@studio/networks/accounts/accounts";
import { disconnectAccount } from "@studio/networks/accounts/disconnect";
import { accountActor, accountDeps, accountScope } from "../../../../lib/accounts";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Body: { apps, company }. Changes which apps (or the company) the account is linked to. */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.accounts");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  const apps = Array.isArray(body.apps) ? body.apps.filter((x): x is string => typeof x === "string") : [];
  const result = await changeLinks(
    await accountDeps(),
    accountActor(guard.session, request),
    accountScope(guard.session),
    id,
    {
      apps,
      company: body.company === true,
    },
  );
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { account: result.account });
}

/** Disconnects the account: revokes the token where the network allows it, deletes the tokens, returns queued posts to drafts. */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.accounts");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const result = await disconnectAccount(
    await accountDeps(),
    accountActor(guard.session, request),
    accountScope(guard.session),
    id,
  );
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, result);
}
