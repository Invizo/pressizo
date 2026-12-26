import { handleToken } from "@studio/core/tools/oauth/http";
import { authDeps } from "../../../lib/auth";

export const dynamic = "force-dynamic";

/** Public (RFC 6749): a code with its verifier, or a renewal token, becomes access. That secret is the credential. */
export async function POST(request: Request): Promise<Response> {
  return handleToken(authDeps(), request);
}
