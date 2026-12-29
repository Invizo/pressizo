import { eq } from "drizzle-orm";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { settings } from "../db/schema";

/**
 * The name of the company this Studio belongs to. It stands on what leaves the Studio on paper, such as a proposal.
 * Nobody has to give one: then nothing stands there.
 */

const KEY = "workspace.name";
export const WORKSPACE_NAME_MAX = 80;

export async function readWorkspaceName(db: Pick<Db, "select">): Promise<string> {
  const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, KEY));
  return typeof row?.value === "string" ? row.value : "";
}

export type WorkspaceNameResult =
  { ok: true; name: string } | { ok: false; status: 400; code: "invalid"; message: string };

/** The caller has checked "workspace.setup". An empty name takes it away. */
export async function setWorkspaceName(
  db: Db,
  actor: { memberId: string; email: string; name: string; ip: string | null },
  value: unknown,
): Promise<WorkspaceNameResult> {
  const name = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : null;
  if (name === null || [...name].length > WORKSPACE_NAME_MAX)
    return {
      ok: false,
      status: 400,
      code: "invalid",
      message: `The name can have up to ${WORKSPACE_NAME_MAX} characters.`,
    };
  await db.transaction(async (tx) => {
    const before = await readWorkspaceName(tx);
    if (before === name) return;
    const row = { value: name, updatedBy: actor.memberId, updatedAt: new Date() };
    await tx
      .insert(settings)
      .values({ key: KEY, ...row })
      .onConflictDoUpdate({ target: settings.key, set: row });
    await record(tx, {
      action: "workspace.name_changed",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip,
      details: { before: before || null, after: name || null },
    });
  });
  return { ok: true, name };
}
