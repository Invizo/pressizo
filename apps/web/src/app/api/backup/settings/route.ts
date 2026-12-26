import { jsonResponse } from "@studio/core/auth/http";
import { saveBackupSettings } from "@studio/core/backup/settings";
import { readJsonBody } from "@studio/core/rbac/roles-http";
import { backupActor, backupDeps, fieldsResponse } from "../../../../lib/backup";
import { guardRequest } from "../../../../lib/guard";

export const dynamic = "force-dynamic";

/** Changes the parts of the backup settings that the body names. */
export async function PATCH(request: Request): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { db, start } = await backupDeps();
  const actor = backupActor(guard.session, request);
  const result = await saveBackupSettings(db, actor, await readJsonBody(request), start);
  return result.ok ? jsonResponse(200, { settings: result.settings }) : fieldsResponse(result.fields);
}
