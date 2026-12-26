import { handleInviteAccept } from "@studio/core/team/http";
import { authDeps } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

// Public entry point: the invite link plus the code mailed to the invited address make the session.
export async function POST(request: Request): Promise<Response> {
  return handleInviteAccept(authDeps(), request);
}
