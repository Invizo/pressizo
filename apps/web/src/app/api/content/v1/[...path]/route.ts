import { nothingHere } from "@studio/core/website/guard";

export const dynamic = "force-dynamic";

/** Any other address: a short answer for programs instead of the Studio's page for lost visitors. */
export function GET(request: Request): Response {
  return nothingHere(request);
}
export { GET as HEAD, GET as POST, GET as PUT, GET as PATCH, GET as DELETE, GET as OPTIONS };
