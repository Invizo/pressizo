import { foundPicture } from "@studio/networks/accounts/found-picture";
import { accountDeps, browserSession } from "../../../../../../lib/accounts";
import { guardRequest } from "../../../../../../lib/guard";
import { pictureResponse } from "../../../../../../lib/picture-response";

export const dynamic = "force-dynamic";

/** ?account=<externalId>. The picture of an account a sign-in found, for the browser session that signed in. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const guard = await guardRequest(request, "social.accounts");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const account = new URL(request.url).searchParams.get("account") ?? "";
  return pictureResponse(await foundPicture(await accountDeps(), id, browserSession(guard.session), account));
}
