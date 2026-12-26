import { openApi } from "@studio/api/rest";
import { config } from "@studio/core/config";

export const dynamic = "force-dynamic";

/** Public: the description of the API, the same for every Studio of this version. It holds no workspace data. */
export function GET(): Response {
  return Response.json(openApi(config().APP_URL), { headers: { "cache-control": "no-store" } });
}
