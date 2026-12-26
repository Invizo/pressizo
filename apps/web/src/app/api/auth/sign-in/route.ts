import { handlePasswordSignIn } from "@studio/core/auth/account-http";
import { authDeps } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

// Public: exchanges an email address and password for a session. Wrong tries count toward the lockout of the address.
export async function POST(request: Request): Promise<Response> {
  return handlePasswordSignIn(authDeps(), request);
}
