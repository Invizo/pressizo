import { handleConfirmRegistration } from "@studio/core/auth/account-http";
import { authDeps } from "../../../../../lib/auth";

export const dynamic = "force-dynamic";

// Public: the emailed code confirms the account. It opens nothing until someone approves it, or an invite is waiting.
export async function POST(request: Request): Promise<Response> {
  return handleConfirmRegistration(authDeps(), request);
}
