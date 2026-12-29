import type { StudioDeps } from "@studio/api/operation";
import { clientIp } from "@studio/core/auth/http";
import type { ResolvedSession } from "@studio/core/auth/sessions";
import { config } from "@studio/core/config";
import { db } from "@studio/core/db/client";
import type { Via } from "@studio/core/logging/context";
import { guardTool as coreGuardTool, type ToolOutcome } from "@studio/core/tools/guard";
import { resourceOf } from "@studio/core/tools/oauth/addresses";
import type { TokenDeps, ToolActor } from "@studio/core/tools/tokens";
import { accountDeps } from "./accounts";
import { aiDeps } from "./ai";
import { authDeps } from "./auth";
import { backupDeps } from "./backup";
import { postDeps } from "./blog";
import { mediaDeps } from "./media";
import { publishDeps } from "./publishing";
import { workspaceZone } from "./time-zone";

/** What connected tools need from this process. The same services and settings the pages use. */
export async function studioDeps(): Promise<StudioDeps> {
  const cfg = config();
  const zone = await workspaceZone();
  return {
    db: db(),
    auth: authDeps(),
    timeZone: zone.zone,
    zoneMissing: !zone.chosen,
    appUrl: cfg.APP_URL,
    media: mediaDeps,
    accounts: accountDeps,
    publishing: publishDeps,
    posts: postDeps,
    ai: aiDeps,
    backup: backupDeps,
    now: () => new Date(),
  };
}

/** The guard for /mcp and /api/v1: a bearer token of a member who may use tools now, at the address it is good for. */
export const guardTool = (
  request: Request,
  kind: Via["kind"],
  code: string | null = null,
): Promise<ToolOutcome> => coreGuardTool(authDeps(), request, kind, code);

/** Database and secret for tokens, connected apps and the sign-in for tools. */
export const tokenDeps = (): TokenDeps => ({ db: db(), secret: config().AUTH_SECRET });

/** The member behind a change to tokens, connected apps or the settings for tools, always as themselves. */
export const toolActor = (session: ResolvedSession, request: Request): ToolActor => ({
  memberId: session.member.id,
  email: session.member.email,
  name: session.member.name,
  ip: clientIp(request.headers, authDeps().trustProxy),
});

/** The address tools connect to. A connection's own address is this one, a slash and its code. */
export const mcpAddress = (): string => resourceOf(config().APP_URL);
