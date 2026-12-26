import { jsonResponse } from "@studio/core/auth/http";
import { ImportError, receiveUpload } from "@studio/core/backup/import";
import { backupDeps, refusedUnlessOwner } from "../../../../../lib/backup";
import { guardRequest } from "../../../../../lib/guard";
import { refusedForImport } from "../../../../../lib/maintenance";

export const dynamic = "force-dynamic";

/** Takes a backup as the raw request body, writes it to the disk as it arrives and says what it holds. */
export async function POST(request: Request): Promise<Response> {
  const closed = refusedForImport();
  if (closed) return closed;
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const refused = refusedUnlessOwner(guard.session);
  if (refused) return refused;
  const declared = Number(request.headers.get("content-length"));
  try {
    if (!request.body) throw new ImportError("Choose a file.");
    const size = Number.isFinite(declared) && declared > 0 ? declared : null;
    return jsonResponse(200, { checked: await receiveUpload(await backupDeps(), request.body, size) });
  } catch (error) {
    if (!(error instanceof ImportError)) throw error;
    return jsonResponse(422, { error: "invalid", message: error.message });
  }
}
