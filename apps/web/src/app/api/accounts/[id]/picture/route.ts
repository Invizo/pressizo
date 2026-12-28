import { accountPicture } from "@studio/networks/accounts/found-picture";
import { accountDeps, accountScope } from "../../../../../lib/accounts";
import { guardRequest } from "../../../../../lib/guard";
import { pictureResponse } from "../../../../../lib/picture-response";

export const dynamic = "force-dynamic";

/** The picture of a connected account the member may see. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const guard = await guardRequest(request, "social.accounts");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  return pictureResponse(await accountPicture(await accountDeps(), accountScope(guard.session), id));
}
