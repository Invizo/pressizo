import { eq } from "drizzle-orm";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { settings } from "../db/schema";

/** The workspace's settings for connected tools. One row; missing or unreadable means that tools are off. */

const KEY = "tools.access";

export const TOOL_ACCESS = ["off", "owners", "chosen", "everyone"] as const;
export type ToolAccess = (typeof TOOL_ACCESS)[number];

export type ToolSettings = {
  /** Who may connect their own tools. "off" stops every tool, whoever connected it. */
  access: ToolAccess;
  /** Only with "chosen": the roles and members who may. Owners always may. */
  roles?: string[];
  members?: string[];
  /** Tools may only read, whatever their scopes are. */
  readOnly: boolean;
  /** Tools with the publish scope may change what the public sees. */
  publishing: boolean;
};

export const TOOLS_OFF: ToolSettings = { access: "off", readOnly: false, publishing: false };

function parse(value: unknown): ToolSettings | null {
  if (!value || typeof value !== "object") return null;
  const { access, readOnly, publishing, roles, members } = value as Record<string, unknown>;
  if (!(TOOL_ACCESS as readonly unknown[]).includes(access)) return null;
  if (typeof readOnly !== "boolean" || typeof publishing !== "boolean") return null;
  if (access !== "chosen") return { access: access as ToolAccess, readOnly, publishing };
  const [chosenRoles, chosenMembers] = [ids(roles), ids(members)];
  if (!chosenRoles || !chosenMembers || chosenRoles.length + chosenMembers.length === 0) return null;
  return { access, readOnly, publishing, roles: chosenRoles, members: chosenMembers };
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CHOSEN = 500;

/** A list of IDs, once each and always in the same order. Null when it is anything else. */
function ids(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_CHOSEN) return null;
  return value.every((id): id is string => typeof id === "string" && ID.test(id))
    ? [...new Set(value)].sort()
    : null;
}

export async function readToolSettings(db: Pick<Db, "select">): Promise<ToolSettings> {
  const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, KEY));
  return parse(row?.value) ?? TOOLS_OFF;
}

export type ToolSettingsResult =
  { ok: true; settings: ToolSettings } | { ok: false; status: number; code: string; message: string };

/** Changes the settings. The route asks for `workspace.setup` first. Applies to the next call of every tool. */
export async function setToolSettings(
  db: Db,
  actor: { memberId: string; email: string; name: string; ip: string | null },
  value: unknown,
): Promise<ToolSettingsResult> {
  const next = parse(value);
  if (!next)
    return {
      ok: false,
      status: 400,
      code: "bad_request",
      message:
        "Choose who may create their own connection: nobody, Owners, at least one role or person, or everyone.",
    };
  const before = await readToolSettings(db);
  if (JSON.stringify(before) === JSON.stringify(next)) return { ok: true, settings: next };
  await db.transaction(async (tx) => {
    await tx
      .insert(settings)
      .values({ key: KEY, value: next, updatedBy: actor.memberId })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: next, updatedBy: actor.memberId, updatedAt: new Date() },
      });
    await record(tx, {
      action: "tools.settings_changed",
      memberId: actor.memberId,
      actorEmail: actor.email,
      actorName: actor.name,
      ip: actor.ip,
      details: { before, after: next },
    });
  });
  return { ok: true, settings: next };
}

/**
 * Whether this member may connect their own tools now. An Owner is whoever holds "Set up connections"; only the Owner
 * role can. A connection that somebody else made for a member does not ask this (tools/connections.ts).
 */
export function mayConnectTools(
  current: ToolSettings,
  { member, role }: { member: { id: string }; role: { id: string; permissions: readonly string[] } },
): boolean {
  if (current.access === "off") return false;
  if (current.access === "everyone" || role.permissions.includes("workspace.setup")) return true;
  if (current.access !== "chosen") return false;
  return Boolean(current.roles?.includes(role.id) || current.members?.includes(member.id));
}

export const TOOL_ACCESS_MESSAGES = {
  off: "Connected tools are off in this Studio. An Owner can turn them on, on the API & MCP page.",
  ownersOnly:
    "Only Owners may connect their own tools in this Studio. Somebody who manages connections can make one for you.",
  chosenOnly:
    "Your role may not connect its own tools in this Studio. Somebody who manages connections can make one for you.",
} as const;

export type ToolAccessCode = "tools_off" | "tools_owners_only" | "tools_not_chosen";

/** Why `mayConnectTools` said no. */
export function whyNoTools(current: ToolSettings): { code: ToolAccessCode; message: string } {
  if (current.access === "off") return { code: "tools_off", message: TOOL_ACCESS_MESSAGES.off };
  return current.access === "chosen"
    ? { code: "tools_not_chosen", message: TOOL_ACCESS_MESSAGES.chosenOnly }
    : { code: "tools_owners_only", message: TOOL_ACCESS_MESSAGES.ownersOnly };
}
