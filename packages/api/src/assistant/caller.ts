import type { GuardSession } from "@studio/core/rbac/authorize";
import type { ToolSettings } from "@studio/core/tools/access";
import { narrow } from "@studio/core/tools/bearer";
import { mayRun, type ToolCaller } from "@studio/core/tools/guard";
import { TOOL_SCOPES } from "@studio/core/tools/scopes";
import { CATALOGUE } from "../catalogue";
import type { Operation } from "../operation";

/**
 * The assistant acts for the member who is signed in, with their permissions and through the same operations as a
 * connected tool. The workspace's settings for connected tools do not apply to it: those are for programs that act
 * alone, and here the member approves every change.
 */
const SETTINGS: ToolSettings = { access: "everyone", readOnly: false, publishing: true };

export const assistantCaller = (session: GuardSession, ip: string | null): ToolCaller => ({
  session: narrow(session, TOOL_SCOPES, SETTINGS),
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
});

/** A picture cannot come out of a chat, and the check is part of the answer to every saved social post. */
const LEFT_OUT = new Set(["upload_image", "check_social_post"]);

/** What the assistant can do for this member, always in the same order. */
export const assistantOperations = (caller: ToolCaller): Operation[] =>
  CATALOGUE.filter((o) => !LEFT_OUT.has(o.name) && mayRun(caller, o) === null);

export const titleOfOperation = (name: string): string =>
  CATALOGUE.find((o) => o.name === name)?.title ?? name;
