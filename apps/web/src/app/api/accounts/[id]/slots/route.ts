import { jsonResponse } from "@studio/core/auth/http";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { setAccountSlots } from "@studio/networks/schedule/slots";
import { accountActor, accountDeps, accountScope } from "../../../../../lib/accounts";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Body: { slots: ["09:00", "12:30"] } or { slots: null } for the workspace default. Needs "social.accounts". */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "social.accounts");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const body = await readJsonBody(request);
  const slots =
    body.slots === null
      ? null
      : Array.isArray(body.slots)
        ? body.slots.filter((x): x is string => typeof x === "string")
        : undefined;
  if (slots === undefined)
    return jsonResponse(400, {
      error: "bad_slots",
      message: 'Send the posting times as a list, for example ["09:00"].',
    });
  const result = await setAccountSlots(
    await accountDeps(),
    accountActor(guard.session, request),
    accountScope(guard.session),
    id,
    slots,
  );
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(200, { slots: result.slots });
}
