import { jsonResponse } from "@studio/core/auth/http";
import { checkSource, ImportError } from "@studio/core/backup/import";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { backupDeps, refusedUnlessOwner } from "../../../../../lib/backup";
import { importSource } from "../../../../../lib/import-source";
import { guardRequest } from "../../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Says what a backup holds, without changing anything. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const refused = refusedUnlessOwner(guard.session);
  if (refused) return refused;
  try {
    const checked = await checkSource(await backupDeps(), importSource(await readJsonBody(request)));
    return jsonResponse(200, { checked });
  } catch (error) {
    if (!(error instanceof ImportError)) throw error;
    return jsonResponse(422, { error: "invalid", message: error.message });
  }
}
