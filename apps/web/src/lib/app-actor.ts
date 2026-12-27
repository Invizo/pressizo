import type { SwitchActor } from "@studio/core/apps/switches";
import { clientIp } from "@studio/core/auth/http";
import type { ResolvedSession } from "@studio/core/auth/sessions";
import { authDeps } from "./auth";

/** The signed-in member as the actor of a change to an app. */
export const appActor = ({ member }: ResolvedSession, request: Request): SwitchActor => ({
  memberId: member.id,
  email: member.email,
  name: member.name,
  ip: clientIp(request.headers, authDeps().trustProxy),
});
