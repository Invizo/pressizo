import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { confirmPending } from "@studio/networks/accounts/connect";
import { accountActor, accountDeps, accountScope, browserSession } from "../../../../../../lib/accounts";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Body: { accounts: [{ externalId, apps, company }] }. Saves the chosen accounts, each linked to its own apps. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.accounts");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  const accounts = (Array.isArray(body.accounts) ? body.accounts : []).flatMap((item: unknown) => {
    const choice = (item ?? {}) as Record<string, unknown>;
    if (typeof choice.externalId !== "string") return [];
    const apps = Array.isArray(choice.apps) ? choice.apps : [];
    return [
      {
        externalId: choice.externalId,
        apps: apps.filter((x): x is string => typeof x === "string"),
        company: choice.company === true,
      },
    ];
  });
  const result = await confirmPending(
    await accountDeps(),
    accountActor(guard.session, request),
    accountScope(guard.session),
    browserSession(guard.session),
    { id, accounts },
  );
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { accounts: result.accounts });
}
