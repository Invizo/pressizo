import { asc, eq } from "drizzle-orm";
import { members, notifications, roles } from "../db/schema";
import type { AuthFixture } from "../testing/auth-fixture";
import type { Db } from "../db/client";
import type { GuardSession } from "../rbac/authorize";
import type { Permission } from "../rbac/permissions";
import { createProject, getProject, type NewProject } from "./projects";
import { createTask, updateTask, type NewTask, type TaskChange } from "./tasks";

/** Short calls for the tests of projects and tasks. The team's day is a Friday. */
export const TODAY = "2027-01-15";
export const OPTIONS = { today: TODAY };
export const WORKER: Permission[] = ["marketing.tasks", "blog.view"];
export const MANAGER: Permission[] = [...WORKER, "marketing.manage"];

export const sessionOf = (
  id: string,
  name: string,
  permissions: Permission[] = WORKER,
  appScope: string[] | null = null,
): GuardSession => ({
  member: { id, email: `${name.toLowerCase()}@example.com`, name, appScope },
  role: { id: "r", key: null, name: "Role", permissions },
});

/** A member whose role works on tasks, as `sessionOf` says it does. */
export async function addWorker(fx: AuthFixture, email: string): Promise<string> {
  const id = await fx.addMember(email);
  const [writer] = await fx.db.select({ id: roles.id }).from(roles).where(eq(roles.builtInKey, "writer"));
  await fx.db.update(members).set({ roleId: writer!.id }).where(eq(members.id, id));
  return id;
}

export async function aProject(db: Db, session: GuardSession, input: Partial<NewProject> = {}) {
  const made = await createProject(db, session, { name: "New website", ...input });
  if (!made.ok) throw new Error(made.message);
  return (await getProject(db, session, made.id))!;
}
export async function aTask(db: Db, session: GuardSession, input: Omit<NewTask, "name"> & { name?: string }) {
  const made = await createTask(db, session, { name: "A task", ...input }, OPTIONS);
  if (!made.ok) throw new Error(made.message);
  return made.id;
}
export async function set(
  db: Db,
  session: GuardSession,
  id: string,
  fields: TaskChange["fields"],
  today = TODAY,
) {
  const saved = await updateTask(db, session, id, { fields }, { today });
  if (!saved.ok) throw new Error(saved.message);
  return saved;
}
export const notices = async (db: Db, memberId: string) =>
  (
    await db
      .select({ kind: notifications.kind, message: notifications.message, link: notifications.link })
      .from(notifications)
      .where(eq(notifications.memberId, memberId))
      .orderBy(asc(notifications.createdAt))
  ).map((n) => `${n.kind}: ${n.message}`);
