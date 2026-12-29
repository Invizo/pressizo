import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { docPeople } from "@studio/core/docs/people";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** The members who can be mentioned, by name only. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  return jsonResponse(200, { people: await docPeople(db()) });
}
