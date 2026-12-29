import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { taskComments, taskParts, tasks } from "../db/schema";
import { isUuid } from "../docs/schema";
import { shortLabel } from "../activity/short-label";
import { notifyLatest } from "../notifications/notify";
import type { GuardSession } from "../rbac/authorize";
import { fail, taskNotFound, WORK_LIMITS, WORK_MESSAGES, type WorkFailure } from "./messages";
import { mentioned, taskPeople } from "./people";
import type { SaveOptions, Tx } from "./projects";
import { taskLink } from "./link";
import { heldTask } from "./tasks";

/** The parts of a task to tick, and what the team writes about it. */

const cleanName = (name: string) => name.trim().replace(/\s+/g, " ");

/** Parts are a change of their task, so a next one with a ticked part is not taken back (tasks.ts, takeBackNext). */
const touch = (tx: Tx, taskId: string, now: Date) =>
  tx
    .update(tasks)
    .set({ revision: sql`${tasks.revision} + 1`, updatedAt: now })
    .where(eq(tasks.id, taskId));

export async function addParts(
  db: Db,
  session: GuardSession,
  taskId: string,
  names: readonly string[],
  options: SaveOptions = {},
): Promise<{ ok: true; ids: string[] } | WorkFailure> {
  const clean = names.map(cleanName).filter(Boolean);
  if (clean.length === 0) return fail(400, "part_needed", WORK_MESSAGES.partName);
  if (clean.some((n) => n.length > WORK_LIMITS.name)) return fail(400, "name_long", WORK_MESSAGES.nameLong);
  return db.transaction(async (tx) => {
    if (!(await heldTask(tx, session, taskId))) return taskNotFound();
    const [has] = await tx
      .select({ n: sql<number>`count(*)::int`, last: sql<number>`coalesce(max(${taskParts.position}), -1)` })
      .from(taskParts)
      .where(eq(taskParts.taskId, taskId));
    if (has!.n + clean.length > WORK_LIMITS.part) return fail(400, "parts_many", WORK_MESSAGES.partsMany);
    const made = await tx
      .insert(taskParts)
      .values(clean.map((name, i) => ({ taskId, name, position: has!.last + 1 + i })))
      .returning({ id: taskParts.id });
    await touch(tx, taskId, options.now ?? new Date());
    return { ok: true as const, ids: made.map((m) => m.id) };
  });
}

export async function changePart(
  db: Db,
  session: GuardSession,
  taskId: string,
  partId: string,
  change: { name?: string | undefined; done?: boolean | undefined },
  options: SaveOptions = {},
): Promise<{ ok: true } | WorkFailure> {
  const name = change.name === undefined ? undefined : cleanName(change.name);
  if (name === "") return fail(400, "part_needed", WORK_MESSAGES.partName);
  if (name && name.length > WORK_LIMITS.name) return fail(400, "name_long", WORK_MESSAGES.nameLong);
  return db.transaction(async (tx) => {
    if (!(await heldTask(tx, session, taskId))) return taskNotFound();
    if (!isUuid(partId)) return fail(404, "part_gone", WORK_MESSAGES.partGone);
    const set = { ...(name && { name }), ...(change.done !== undefined && { done: change.done }) };
    const here = and(eq(taskParts.id, partId), eq(taskParts.taskId, taskId));
    const found =
      Object.keys(set).length > 0
        ? await tx.update(taskParts).set(set).where(here).returning({ id: taskParts.id })
        : await tx.select({ id: taskParts.id }).from(taskParts).where(here);
    if (found.length === 0) return fail(404, "part_gone", WORK_MESSAGES.partGone);
    await touch(tx, taskId, options.now ?? new Date());
    return { ok: true as const };
  });
}

export async function deletePart(
  db: Db,
  session: GuardSession,
  taskId: string,
  partId: string,
  options: SaveOptions = {},
): Promise<{ ok: true } | WorkFailure> {
  return db.transaction(async (tx) => {
    if (!(await heldTask(tx, session, taskId))) return taskNotFound();
    const gone = isUuid(partId)
      ? await tx
          .delete(taskParts)
          .where(and(eq(taskParts.id, partId), eq(taskParts.taskId, taskId)))
          .returning({ id: taskParts.id })
      : [];
    if (gone.length === 0) return fail(404, "part_gone", WORK_MESSAGES.partGone);
    await touch(tx, taskId, options.now ?? new Date());
    return { ok: true as const };
  });
}

/** Writes a comment. Whoever is named in it with "@" gets a notice, and so does the person of the task. */
export async function addComment(
  db: Db,
  session: GuardSession,
  taskId: string,
  text: string,
  options: SaveOptions = {},
): Promise<{ ok: true; id: string } | WorkFailure> {
  const clean = text.trim();
  if (!clean) return fail(400, "text_needed", WORK_MESSAGES.commentNeeded);
  if (clean.length > WORK_LIMITS.comment) return fail(400, "too_long", WORK_MESSAGES.commentLong);
  return db.transaction(async (tx) => {
    const held = await heldTask(tx, session, taskId);
    if (!held) return taskNotFound();
    const { task, project } = held;
    const [made] = await tx
      .insert(taskComments)
      .values({ taskId, text: clean, memberId: session.member.id, createdAt: options.now ?? new Date() })
      .returning({ id: taskComments.id });
    const people = await taskPeople(tx, project.appSlug);
    const named = new Set(mentioned(clean, people));
    const concerned = new Set([...named, ...(task.personId ? [task.personId] : [])]);
    concerned.delete(session.member.id);
    for (const memberId of concerned) {
      if (!people.some((p) => p.id === memberId)) continue;
      const mention = named.has(memberId);
      await notifyLatest(tx, {
        memberId,
        kind: mention ? "task.mention" : "task.comment",
        message: `${session.member.name || session.member.email} ${mention ? "mentioned you" : "commented"} in "${shortLabel(task.name)}".`,
        link: taskLink(project.id, taskId),
      });
    }
    return { ok: true as const, id: made!.id };
  });
}

/** Deletes a comment of one's own. */
export async function deleteComment(
  db: Db,
  session: GuardSession,
  taskId: string,
  commentId: string,
): Promise<{ ok: true } | WorkFailure> {
  return db.transaction(async (tx) => {
    if (!(await heldTask(tx, session, taskId))) return taskNotFound();
    const gone = isUuid(commentId)
      ? await tx
          .delete(taskComments)
          .where(
            and(
              eq(taskComments.id, commentId),
              eq(taskComments.taskId, taskId),
              eq(taskComments.memberId, session.member.id),
            ),
          )
          .returning({ id: taskComments.id })
      : [];
    return gone.length > 0 ? { ok: true as const } : fail(404, "comment_gone", WORK_MESSAGES.commentGone);
  });
}
