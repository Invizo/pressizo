import { Readable } from "node:stream";
import { record } from "@studio/core/activity/record";
import { packBackup } from "@studio/core/backup/archive";
import { linkToDump } from "@studio/core/backup/bucket";
import { executionById } from "@studio/core/backup/executions";
import { openStorage, storageById } from "@studio/core/backup/storages";
import { backupActor, backupDeps, isId, notFound } from "../../../../../../lib/backup";
import { guardRequest } from "../../../../../../lib/guard";

export const dynamic = "force-dynamic";

/**
 * A backup as a file. From this server it is one archive with the database and the files; when only a storage has it,
 * the answer leads to the database there, with a link that works for 15 minutes.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const guard = await guardRequest(request, "workspace.setup");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const deps = await backupDeps();
  const run = isId(id) ? await executionById(deps, id) : null;
  const copy = run?.copies.find((c) => c.ok && c.storageId);
  if (!run?.name || (!run.local && !copy)) return notFound();

  const storage = run.local ? null : await storageById(deps.db, copy!.storageId!);
  if (!run.local && !storage) return notFound();
  const actor = backupActor(guard.session, request);
  await record(deps.db, {
    action: "backup.downloaded",
    memberId: actor.memberId,
    actorEmail: actor.email,
    actorName: actor.name,
    ip: actor.ip,
    targetType: "backup",
    targetId: run.id,
    targetLabel: run.name,
  });
  if (storage) {
    const location = await linkToDump(openStorage(deps, storage), run.name);
    return new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
  }
  return new Response(Readable.toWeb(await packBackup(deps.dir, run.name)) as ReadableStream, {
    headers: {
      "content-type": "application/gzip",
      "content-disposition": `attachment; filename="${run.name}.tar.gz"`,
      "cache-control": "no-store",
    },
  });
}
