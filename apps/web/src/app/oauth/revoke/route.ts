import { handleRevoke } from "@studio/core/tools/oauth/http";
import { authDeps } from "../../../lib/auth";

export const dynamic = "force-dynamic";

/** Public (RFC 7009): a tool gives its access back. Holding the token is the credential. */
export async function POST(request: Request): Promise<Response> {
  return handleRevoke(authDeps(), request);
}
