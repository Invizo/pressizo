import type { GuardSession } from "@studio/core/rbac/authorize";
import type { ToolSettings } from "@studio/core/tools/access";
import { mayRun, type ToolCaller } from "@studio/core/tools/guard";
import { TOOL_SCOPES } from "@studio/core/tools/scopes";
import { EVERYTHING } from "../catalogue";
import type { Operation } from "../operation";
import { TITLES } from "./more";

/**
 * The assistant acts for the member who is signed in, with all of their permissions. It has the operations of a
 * connected tool and those that only it gets, which reach what the member keeps for themselves and the workspace. The
 * settings for connected tools do not apply to it: those are for programs that act alone, and here the member sees and
 * applies every change.
 */
const SETTINGS: ToolSettings = { access: "everyone", readOnly: false, publishing: true };

export const assistantCaller = (
  session: GuardSession,
  ip: string | null,
  sessionId: string | null = null,
): ToolCaller => ({
  session,
  credential: {
    kind: "token",
    id: session.member.id,
    name: "Assistant",
    scopes: [...TOOL_SCOPES],
    firstUse: false,
    connection: null,
  },
  settings: SETTINGS,
  via: { kind: "assistant", name: "Assistant" },
  ip,
  sessionId,
});

/** A picture cannot come out of a chat, and the check is part of the answer to every saved social post. */
export const LEFT_OUT = new Set(["upload_image", "check_social_post"]);

/** What the assistant can do for this member, always in the same order. */
export const assistantOperations = (caller: ToolCaller): Operation[] =>
  EVERYTHING.filter((o) => !LEFT_OUT.has(o.name) && mayRun(caller, o) === null);

export const titleOfOperation = (name: string): string =>
  EVERYTHING.find((o) => o.name === name)?.title ?? TITLES[name] ?? name;
