import { csrfTokenFor } from "@studio/core/auth/csrf";
import { db } from "@studio/core/db/client";
import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";
import { listAppOptions } from "@studio/core/team/apps";
import { mayManageProjects } from "@studio/core/work/access";
import { timeZone, today } from "./time-zone";
import type { WorkUse } from "../components/work/work-context";

/** What the parts for tasks need to know about the member, for each page that shows some. */
export async function workUse(session: GuardSession & { session: { csrfSecret: string } }): Promise<WorkUse> {
  const held = effectivePermissions(session);
  const [apps, zone, day] = await Promise.all([
    listAppOptions(db(), session.member.appScope),
    timeZone(),
    today(),
  ]);
  return {
    csrfToken: csrfTokenFor(session.session.csrfSecret),
    timeZone: zone,
    today: day,
    memberId: session.member.id,
    canManage: mayManageProjects(session),
    canFiles: held.includes("blog.view"),
    canUpload: held.includes("blog.upload") && session.member.appScope?.length !== 0,
    apps: apps.map(({ slug, name }) => ({ slug, name })),
  };
}
