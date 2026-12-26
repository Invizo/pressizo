import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { record } from "../activity/record";
import { knownApps, lockApp } from "../apps/lock";
import { AI_LIMITS } from "../ai/instructions";
import type { Db } from "../db/client";
import { writingSkills } from "../db/schema";
import type { GuardSession } from "../rbac/authorize";
import { planKinds, planReaches, type PlanKind } from "./access";

export type SkillRow = typeof writingSkills.$inferSelect;
export type SkillInput = { name: string; instructions: string; kind: PlanKind; appSlug?: string | null };
export type SkillFailure = { ok: false; status: number; code: string; message: string };

export const SKILL_NAME_MAX = 60;
export const SKILL_MESSAGES = {
  nameNeeded: "Give the skill a name, so you can find it in the list.",
  nameLong: `Keep the name under ${SKILL_NAME_MAX} characters.`,
  nameTaken: "Another skill already has this name. Choose a different one.",
  instructionsNeeded: "Write what the AI should follow.",
  instructionsLong: `Keep the instructions under ${AI_LIMITS.skillChars.toLocaleString("en-US")} characters.`,
  notFound: "That skill does not exist, or it belongs to an app you do not work on.",
  appNotFound: "That app does not exist, or you do not work on it.",
  forbidden: "Your role does not allow this.",
} as const;

const fail = (status: number, code: string, message: string): SkillFailure => ({
  ok: false,
  status,
  code,
  message,
});

/** The skills the member may use, by name: those for every app and those of the apps they work on. */
export async function listSkills(db: Db, session: GuardSession): Promise<SkillRow[]> {
  const kinds = planKinds(session);
  if (kinds.length === 0) return [];
  const scope = session.member.appScope;
  const mine = scope?.length
    ? or(isNull(writingSkills.appSlug), inArray(writingSkills.appSlug, scope))
    : scope
      ? isNull(writingSkills.appSlug)
      : undefined;
  return db
    .select()
    .from(writingSkills)
    .where(and(inArray(writingSkills.kind, kinds), mine))
    .orderBy(asc(sql`lower(${writingSkills.name})`));
}

/** One skill if it exists and the member may use it. */
export async function getSkill(db: Db, session: GuardSession, id: string): Promise<SkillRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db.select().from(writingSkills).where(eq(writingSkills.id, id));
  return row && planReaches(session, row) ? row : null;
}

/** The fields as they will be stored, or why they can't be. `exceptId` is the skill being changed. */
async function checked(
  db: Db,
  session: GuardSession,
  input: SkillInput,
  exceptId?: string,
): Promise<{ ok: true; values: Required<SkillInput> } | SkillFailure> {
  const name = input.name.trim().replace(/\s+/g, " ");
  const instructions = input.instructions.trim();
  const appSlug = input.appSlug || null;
  if (!planKinds(session).includes(input.kind)) return fail(403, "forbidden", SKILL_MESSAGES.forbidden);
  if (!name) return fail(400, "name_needed", SKILL_MESSAGES.nameNeeded);
  if (name.length > SKILL_NAME_MAX) return fail(400, "name_long", SKILL_MESSAGES.nameLong);
  if (!instructions) return fail(400, "instructions_needed", SKILL_MESSAGES.instructionsNeeded);
  if (instructions.length > AI_LIMITS.skillChars)
    return fail(400, "instructions_long", SKILL_MESSAGES.instructionsLong);
  if (appSlug) {
    const [app] = await knownApps(db, [appSlug]);
    if (!app || !planReaches(session, { kind: input.kind, appSlug }))
      return fail(404, "app_not_found", SKILL_MESSAGES.appNotFound);
  }
  const [same] = await db
    .select({ id: writingSkills.id })
    .from(writingSkills)
    .where(
      and(
        sql`lower(${writingSkills.name}) = ${name.toLowerCase()}`,
        exceptId ? ne(writingSkills.id, exceptId) : undefined,
      ),
    );
  if (same) return fail(409, "name_taken", SKILL_MESSAGES.nameTaken);
  return { ok: true, values: { name, instructions, kind: input.kind, appSlug } };
}

type Options = { ip?: string | null };

/** The log names the skill. Its instructions stay out of it. */
const log = (
  db: Db,
  session: GuardSession,
  action: "skill.created" | "skill.updated" | "skill.deleted",
  skill: { id: string; name: string; appSlug: string | null },
  options: Options,
) =>
  record(db, {
    memberId: session.member.id,
    actorEmail: session.member.email,
    actorName: session.member.name,
    ip: options.ip ?? null,
    action,
    targetType: "writing_skill",
    targetId: skill.id,
    targetLabel: skill.name,
    appSlug: skill.appSlug,
  });

export async function createSkill(
  db: Db,
  session: GuardSession,
  input: SkillInput,
  options: Options = {},
): Promise<{ ok: true; id: string } | SkillFailure> {
  const result = await checked(db, session, input);
  if (!result.ok) return result;
  const row = await db.transaction(async (tx) => {
    if (result.values.appSlug && !(await lockApp(tx, result.values.appSlug))) return null;
    const [made] = await tx
      .insert(writingSkills)
      .values({ ...result.values, createdBy: session.member.id })
      .returning({ id: writingSkills.id });
    return made!;
  });
  if (!row) return fail(404, "app_not_found", SKILL_MESSAGES.appNotFound);
  await log(db, session, "skill.created", { id: row.id, ...result.values }, options);
  return { ok: true, id: row.id };
}

export async function updateSkill(
  db: Db,
  session: GuardSession,
  id: string,
  input: Partial<SkillInput>,
  options: Options = {},
): Promise<{ ok: true } | SkillFailure> {
  const existing = await getSkill(db, session, id);
  if (!existing) return fail(404, "not_found", SKILL_MESSAGES.notFound);
  const result = await checked(
    db,
    session,
    {
      name: input.name ?? existing.name,
      instructions: input.instructions ?? existing.instructions,
      kind: input.kind ?? existing.kind,
      appSlug: input.appSlug === undefined ? existing.appSlug : input.appSlug,
    },
    id,
  );
  if (!result.ok) return result;
  const saved = await db.transaction(async (tx) => {
    if (result.values.appSlug && !(await lockApp(tx, result.values.appSlug))) return false;
    await tx
      .update(writingSkills)
      .set({ ...result.values, updatedAt: new Date() })
      .where(eq(writingSkills.id, id));
    return true;
  });
  if (!saved) return fail(404, "app_not_found", SKILL_MESSAGES.appNotFound);
  await log(db, session, "skill.updated", { id, ...result.values }, options);
  return { ok: true };
}

export async function deleteSkill(
  db: Db,
  session: GuardSession,
  id: string,
  options: Options = {},
): Promise<{ ok: true } | SkillFailure> {
  const existing = await getSkill(db, session, id);
  if (!existing) return fail(404, "not_found", SKILL_MESSAGES.notFound);
  await db.delete(writingSkills).where(eq(writingSkills.id, id));
  await log(db, session, "skill.deleted", existing, options);
  return { ok: true };
}
