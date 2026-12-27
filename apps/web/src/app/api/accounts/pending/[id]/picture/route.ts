import { jsonResponse } from "@studio/core/auth/http";
import { foundPicture } from "@studio/networks/accounts/found-picture";
import { accountDeps, browserSession } from "../../../../../../lib/accounts";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** ?account=<externalId>. The picture of an account a sign-in found, for the browser session that signed in. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const guard = await guardRequest(request, "social.accounts");
  if (!guard.ok) return guard.response;
  const { id } = await context.params;
  const account = new URL(request.url).searchParams.get("account") ?? "";
  const bytes = await foundPicture(await accountDeps(), id, browserSession(guard.session), account);
  if (!bytes) return jsonResponse(404, { error: "not_found", message: "There is no picture." });
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": "image/webp",
      "cache-control": "private, max-age=900",
      "x-content-type-options": "nosniff",
    },
  });
}
