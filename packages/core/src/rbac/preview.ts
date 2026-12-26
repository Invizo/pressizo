import { eq } from "drizzle-orm";
import { record } from "../activity/record";
import type { AuthDeps } from "../auth/deps";
import type { ResolvedSession } from "../auth/sessions";
import { roles, sessions } from "../db/schema";

export type PreviewResult =
  { ok: true; roleName: string | null } | { ok: false; status: 400 | 404; message: string };

const UUID = /^[0-9a-f-]{36}$/i;

/** Starts previewing the Studio as a role, on this session only. The caller has passed the guard for "manage roles". */
export async function startPreview(
  deps: AuthDeps,
  by: ResolvedSession,
  roleId: unknown,
  ip: string | null,
): Promise<PreviewResult> {
  const id = typeof roleId === "string" && UUID.test(roleId) ? roleId : null;
  const [role] = id ? await deps.db.select().from(roles).where(eq(roles.id, id)) : [];
  if (!role) return { ok: false, status: 404, message: "That role was not found" };
  await deps.db.update(sessions).set({ previewRoleId: role.id }).where(eq(sessions.id, by.session.id));
  await record(deps.db, {
    action: "role.preview_started",
    memberId: by.member.id,
    actorEmail: by.member.email,
    actorName: by.member.name,
    targetType: "role",
    targetId: role.id,
    targetLabel: role.name,
    ip,
  });
  return { ok: true, roleName: role.name };
}

/** Leaves the preview. Safe to call when none is active. */
export async function endPreview(
  deps: AuthDeps,
  by: ResolvedSession,
  ip: string | null,
): Promise<PreviewResult> {
  await deps.db.update(sessions).set({ previewRoleId: null }).where(eq(sessions.id, by.session.id));
  if (by.preview) {
    await record(deps.db, {
      action: "role.preview_ended",
      memberId: by.member.id,
      actorEmail: by.member.email,
      actorName: by.member.name,
      targetType: "role",
      targetId: by.preview.id,
      targetLabel: by.preview.name,
      ip,
    });
  }
  return { ok: true, roleName: by.preview?.name ?? null };
}
