import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { SEARCH_PERMISSIONS, searchStudio } from "@studio/core/search/search";
import { guardRequest } from "../../../lib/guard";

export const dynamic = "force-dynamic";

/** Docs and posts with these words, as far as the member may open them. Query: q; without it what changed last. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, SEARCH_PERMISSIONS);
  if (!guard.ok) return guard.response;
  const words = new URL(request.url).searchParams.get("q") ?? "";
  return jsonResponse(200, { found: await searchStudio(db(), guard.session, words) });
}
