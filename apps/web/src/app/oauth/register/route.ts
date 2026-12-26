import { handleRegister } from "@studio/core/tools/oauth/http";
import { authDeps } from "../../../lib/auth";

export const dynamic = "force-dynamic";

/** Public (RFC 7591): a tool introduces itself. Limited per network address, refused while tools are off. */
export async function POST(request: Request): Promise<Response> {
  return handleRegister(authDeps(), request);
}
