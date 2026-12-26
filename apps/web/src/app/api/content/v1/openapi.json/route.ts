import { websiteOpenApi } from "@studio/core/website/openapi";
import { websiteDeps } from "../../../../../lib/website";

export const dynamic = "force-dynamic";

/** Public: the description of the API for websites, the same for every Studio of this version. */
export function GET(): Response {
  return Response.json(websiteOpenApi(websiteDeps().appUrl), {
    headers: { "cache-control": "public, max-age=3600" },
  });
}
