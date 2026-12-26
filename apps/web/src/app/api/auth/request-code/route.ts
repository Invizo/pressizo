import { handleRequestCode } from "@studio/core/auth/http";
import { authDeps } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

// Public entry point: this is how a person without a session signs in. Same-origin only.
export async function POST(request: Request): Promise<Response> {
  return handleRequestCode(authDeps(), request);
}
