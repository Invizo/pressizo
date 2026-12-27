import { record } from "../activity/record";
import { shortLabel } from "../activity/short-label";
import { knownApps, lockApp } from "../apps/lock";
import { todayIn } from "../blog/time";
import { ideas, members } from "../db/schema";
import type { Db } from "../db/client";
import { effectivePermissions, type GuardSession } from "../rbac/authorize";
import { ideaPlainText } from "./idea-text";
import { mayPlan, planKinds, planReaches, type PlanKind } from "./access";
import { IDEA_TEXT_MAX } from "./outline";
import { isPast, parsePlanned, plannedText, type PlannedFields } from "./periods";
import { getSkill } from "./skills";
import { and, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";

export type IdeaRow = typeof ideas.$inferSelect;
export type IdeaFailure = { ok: false; status: number; code: string; message: string };
const fail = (status: number, code: string, message: string): IdeaFailure => ({
  ok: false,
  status,
  code,
  message,
});

export const IDEA_MESSAGES = {
  textNeeded: "Write the idea first. A few words are enough.",
  tooLong: "Keep an idea under 2,000 characters. Turn it into a post to write more.",
  notFound: "That idea does not exist, or it belongs to an app you do not work on.",
  appNotFound: "That app does not exist, or you do not work on it.",
  skillNotFound: "That writing skill does not exist any more. Choose another one.",
  noPlannedTime:
    "No posting time is left in the period this idea is planned for. The post is saved as a draft: choose a time for it yourself.",
  kindForbidden: "Your role does not allow this.",
  plannedBad: "Choose a real month or day for this idea, or leave it without one.",
  plannedPast: "That date has passed. Choose this month, a later one, or no date.",
} as const;

const MAX_TOPICS = 10;
const MAX_TOPIC = 40;

/** Topic tags as stored: lower case, trimmed, no duplicates, at most 10 of at most 40 characters. */
export function cleanTopics(input: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of input) {
    const t = raw.trim().toLowerCase().replace(/\s+/g, " ").slice(0, MAX_TOPIC);
    if (t && !out.includes(t)) out.push(t);
    if (out.length === MAX_TOPICS) break;
  }
  return out;
}

const inScope = (session: GuardSession, app: string | null) =>
  app === null || session.member.appScope === null || session.member.appScope.includes(app);

const actorOf = (session: GuardSession, ip?: string | null) => ({
  memberId: session.member.id,
  actorEmail: session.member.email,
  actorName: session.member.name,
  ip: ip ?? null,
});

export type IdeaFilter = {
  app?: string | null;
  topic?: string | null;
  /** Ideas for the blog or for social posts; those for both are part of either. */
  kind?: "blog" | "social" | null;
};

/**
 * Ideas the member may see, newest first: untagged ones are for everyone, tagged ones for members of that app, and
 * only the kinds their role plans (access.ts).
 */
export async function listIdeas(db: Db, session: GuardSession, filter: IdeaFilter): Promise<IdeaRow[]> {
  const scope = session.member.appScope;
  const kinds = planKinds(session).filter((k) => !filter.kind || k === filter.kind || k === "both");
  if (kinds.length === 0) return [];
  const where: SQL[] = [inArray(ideas.kind, kinds)];
  if (scope !== null)
    where.push(
      scope.length > 0 ? or(isNull(ideas.appSlug), inArray(ideas.appSlug, scope))! : isNull(ideas.appSlug),
    );
  if (filter.app) where.push(eq(ideas.appSlug, filter.app));
  if (filter.topic) where.push(sql`${filter.topic.toLowerCase()} = any(${ideas.topics})`);
  return db
    .select()
    .from(ideas)
    .where(and(...where))
    .orderBy(desc(ideas.createdAt), desc(ideas.id));
}

async function appOk(db: Db, session: GuardSession, slug: string | null | undefined): Promise<boolean> {
  if (!slug) return true;
  if (!inScope(session, slug)) return false;
  return (await knownApps(db, [slug])).length > 0;
}

export type IdeaInput = {
  /** Markdown with bold, italic, links, lists and quotes. */
  text: string;
  /** What it is for; both when absent. */
  kind?: PlanKind | undefined;
  appSlug?: string | null;
  topics?: string[];
  /** The writing skill to draft it with. */
  skillId?: string | null;
  /** "2027-03" for some time that month, "2027-03-14" for that day, null for no date yet. */
  plannedFor?: string | null;
  /** Whether Autopilot writes the social post: true, false, or null for what the rule of its app says. */
  autopilot?: boolean | null;
};

type SaveOptions = { ip?: string | null };
/** Whether a month or day has passed depends on the workspace time zone. `now` is for tests. */
type PlanOptions = SaveOptions & { timeZone: string; now?: Date };
/** Without a date to plan, the time zone is not needed. */
type Undated<T extends { plannedFor?: string | null }> = Omit<T, "plannedFor"> & { plannedFor?: null };

function plannedFields(
  value: string | null | undefined,
  options: SaveOptions | PlanOptions,
): { ok: true; fields: PlannedFields } | IdeaFailure {
  if (!value) return { ok: true, fields: { plannedOn: null, plannedExact: false } };
  const planned = parsePlanned(value);
  if (!planned) return fail(400, "planned_bad", IDEA_MESSAGES.plannedBad);
  if (!("timeZone" in options)) throw new Error("Planning a date needs the workspace time zone.");
  if (isPast(planned, todayIn(options.timeZone, options.now)))
    return fail(400, "planned_past", IDEA_MESSAGES.plannedPast);
  return { ok: true, fields: { plannedOn: planned.on, plannedExact: planned.exact } };
}

const label = (text: string) => shortLabel(ideaPlainText(text));

type Created = Promise<{ ok: true; id: string } | IdeaFailure>;
export function createIdea(
  db: Db,
  session: GuardSession,
  input: Undated<IdeaInput>,
  options?: SaveOptions,
): Created;
export function createIdea(db: Db, session: GuardSession, input: IdeaInput, options: PlanOptions): Created;
export async function createIdea(
  db: Db,
  session: GuardSession,
  input: IdeaInput,
  options: SaveOptions | PlanOptions = {},
): Created {
  const text = input.text.trim();
  if (!text) return fail(400, "text_needed", IDEA_MESSAGES.textNeeded);
  if (text.length > IDEA_TEXT_MAX) return fail(400, "too_long", IDEA_MESSAGES.tooLong);
  if (!(await appOk(db, session, input.appSlug)))
    return fail(404, "app_not_found", IDEA_MESSAGES.appNotFound);
  const kind = input.kind ?? "both";
  if (!mayPlan(effectivePermissions(session), kind))
    return fail(403, "forbidden", IDEA_MESSAGES.kindForbidden);
  const planned = plannedFields(input.plannedFor, options);
  if (!planned.ok) return planned;
  if (input.skillId && !(await getSkill(db, session, input.skillId)))
    return fail(404, "skill_not_found", IDEA_MESSAGES.skillNotFound);
  return db.transaction(async (tx) => {
    if (input.appSlug && !(await lockApp(tx, input.appSlug)))
      return fail(404, "app_not_found", IDEA_MESSAGES.appNotFound);
    const [row] = await tx
      .insert(ideas)
      .values({
        text,
        kind,
        skillId: input.skillId || null,
        appSlug: input.appSlug || null,
        topics: cleanTopics(input.topics ?? []),
        ...planned.fields,
        autopilot: input.autopilot ?? null,
        createdBy: session.member.id,
        updatedBy: session.member.id,
      })
      .returning({ id: ideas.id });
    await record(tx, {
      ...actorOf(session, options.ip),
      action: "idea.created",
      targetType: "idea",
      targetId: row!.id,
      targetLabel: label(text),
      appSlug: input.appSlug || null,
    });
    return { ok: true as const, id: row!.id };
  });
}

/** One idea if it exists and the member may see it. */
export async function getIdea(db: Db, session: GuardSession, id: string): Promise<IdeaRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db.select().from(ideas).where(eq(ideas.id, id));
  return row && planReaches(session, row) ? row : null;
}

type Updated = Promise<{ ok: true } | IdeaFailure>;
export function updateIdea(
  db: Db,
  session: GuardSession,
  id: string,
  input: Undated<Partial<IdeaInput>>,
  options?: SaveOptions,
): Updated;
export function updateIdea(
  db: Db,
  session: GuardSession,
  id: string,
  input: Partial<IdeaInput>,
  options: PlanOptions,
): Updated;
export async function updateIdea(
  db: Db,
  session: GuardSession,
  id: string,
  input: Partial<IdeaInput>,
  options: SaveOptions | PlanOptions = {},
): Updated {
  const existing = await getIdea(db, session, id);
  if (!existing) return fail(404, "not_found", IDEA_MESSAGES.notFound);
  const patch: Partial<typeof ideas.$inferInsert> = { updatedAt: new Date() };
  if (input.text !== undefined) {
    const text = input.text.trim();
    if (!text) return fail(400, "text_needed", IDEA_MESSAGES.textNeeded);
    if (text.length > IDEA_TEXT_MAX) return fail(400, "too_long", IDEA_MESSAGES.tooLong);
    patch.text = text;
  }
  if (input.appSlug !== undefined) {
    if (!(await appOk(db, session, input.appSlug)))
      return fail(404, "app_not_found", IDEA_MESSAGES.appNotFound);
    patch.appSlug = input.appSlug || null;
  }
  if (input.kind !== undefined) {
    if (!mayPlan(effectivePermissions(session), input.kind))
      return fail(403, "forbidden", IDEA_MESSAGES.kindForbidden);
    patch.kind = input.kind;
  }
  if (input.skillId !== undefined) {
    if (input.skillId && !(await getSkill(db, session, input.skillId)))
      return fail(404, "skill_not_found", IDEA_MESSAGES.skillNotFound);
    patch.skillId = input.skillId || null;
  }
  if (input.topics !== undefined) patch.topics = cleanTopics(input.topics);
  // An idea keeps the date it has, also when that date has passed since.
  if (input.plannedFor !== undefined && (input.plannedFor || null) !== plannedText(existing)) {
    const planned = plannedFields(input.plannedFor, options);
    if (!planned.ok) return planned;
    Object.assign(patch, planned.fields);
  }
  if (input.autopilot !== undefined) patch.autopilot = input.autopilot;
  // Autopilot publishes without approval what `updatedBy` could publish so. Moving an idea does not vouch for a text
  // somebody else wrote, but any change by a member whose posts need approval makes this one need it too.
  const rewritten = (["text", "topics", "skillId", "appSlug", "kind"] as const).some((k) => k in patch);
  if (rewritten || !effectivePermissions(session).includes("social.schedule"))
    patch.updatedBy = session.member.id;
  // A change ends the try that is running and lets a failed one start again. An idea that was written is written
  // again only when somebody asks for it with `autopilot`.
  const kept = input.autopilot === undefined ? sql`${ideas.autopilotState} = 'written'` : sql`false`;
  const restart = {
    autopilotState: sql`case when ${kept} then ${ideas.autopilotState} end`,
    autopilotAt: sql`case when ${kept} then ${ideas.autopilotAt} end`,
    autopilotError: null,
  };
  const saved = await db.transaction(async (tx) => {
    if (patch.appSlug && !(await lockApp(tx, patch.appSlug))) return false;
    await tx
      .update(ideas)
      .set({ ...patch, ...restart })
      .where(eq(ideas.id, id));
    return true;
  });
  if (!saved) return fail(404, "app_not_found", IDEA_MESSAGES.appNotFound);
  await record(db, {
    ...actorOf(session, options.ip),
    action: "idea.updated",
    targetType: "idea",
    targetId: id,
    targetLabel: label(patch.text ?? existing.text),
    appSlug: (patch.appSlug !== undefined ? patch.appSlug : existing.appSlug) ?? null,
  });
  return { ok: true };
}

export async function deleteIdea(
  db: Db,
  session: GuardSession,
  id: string,
  options: { ip?: string | null } = {},
): Promise<{ ok: true } | IdeaFailure> {
  const existing = await getIdea(db, session, id);
  if (!existing) return fail(404, "not_found", IDEA_MESSAGES.notFound);
  await db.delete(ideas).where(eq(ideas.id, id));
  await record(db, {
    ...actorOf(session, options.ip),
    action: "idea.deleted",
    targetType: "idea",
    targetId: id,
    targetLabel: label(existing.text),
    appSlug: existing.appSlug,
  });
  return { ok: true };
}

/** Display names (or emails) of the members who saved ideas, by member id. */
export async function ideaAuthors(db: Db, rows: readonly IdeaRow[]): Promise<Map<string, string>> {
  return memberNames(
    db,
    rows.map((r) => r.createdBy),
  );
}

/** What each member is called, by id. A member who was removed is missing. */
export async function memberNames(
  db: Db,
  memberIds: readonly (string | null)[],
): Promise<Map<string, string>> {
  const ids = [...new Set(memberIds.filter((x): x is string => !!x))];
  if (ids.length === 0) return new Map();
  const found = await db
    .select({ id: members.id, name: members.name, email: members.email })
    .from(members)
    .where(inArray(members.id, ids));
  return new Map(found.map((m) => [m.id, m.name || m.email]));
}
