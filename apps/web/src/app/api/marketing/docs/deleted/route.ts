import { jsonResponse } from "@studio/core/auth/http";
import { db } from "@studio/core/db/client";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { listDeletedDocs } from "@studio/core/docs/docs";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const guard = await guardRequest(request, DOC_PERMISSION);
  if (!guard.ok) return guard.response;
  return jsonResponse(200, { docs: await listDeletedDocs(db(), guard.session) });
}
