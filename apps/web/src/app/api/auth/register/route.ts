import { handleRegister } from "@studio/core/auth/account-http";
import { authDeps } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

// Public: stores an unconfirmed account and mails a code. The answer is the same for an address that has an account.
export async function POST(request: Request): Promise<Response> {
  return handleRegister(authDeps(), request);
}
