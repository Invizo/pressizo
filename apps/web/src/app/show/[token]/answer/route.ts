import { checkOrigin, clientIp, jsonResponse } from "@studio/core/auth/http";
import { limitOrResponse, LIMITS } from "@studio/core/rate-limit/limiter";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { answerShare } from "@studio/networks/publishing/share";
import { authDeps } from "../../../../lib/auth";
import { shareDeps } from "../../../../lib/publishing";

export const dynamic = "force-dynamic";

/** Public: { name, good, note }. Keeps what a client says about the post. It changes and approves nothing. */
export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  const auth = authDeps();
  const refused =
    checkOrigin(auth, request) ??
    (await limitOrResponse(auth.db, LIMITS.sharedAnswerIp, clientIp(request.headers, auth.trustProxy)));
  if (refused) return refused;
  const body = await readJsonBody(request);
  const result = await answerShare(await shareDeps(), (await context.params).token, {
    name: typeof body.name === "string" ? body.name : "",
    good: body.good === true,
    note: typeof body.note === "string" ? body.note : null,
  });
  if (!result.ok) return jsonResponse(result.status, { error: result.code, message: result.message });
  return jsonResponse(201, { answered: true });
}
