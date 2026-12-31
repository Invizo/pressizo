import type { AiUse } from "@studio/core/ai/catalogue";
import { aiUse } from "@studio/core/ai/connection";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import { ownPictureUrl } from "@studio/core/auth/picture";
import { redirect } from "next/navigation";
import { aiDeps } from "./ai";
import type { ShellApp } from "./apps";
import { visibleHrefs } from "./nav";
import { db } from "@studio/core/db/client";
import { keptInStudio } from "@studio/core/site/storage";
import { listAppOptions } from "@studio/core/team/apps";
import { effectivePermissions } from "@studio/core/rbac/authorize";
import { chosenApp } from "./chosen-app";
import { config } from "@studio/core/config";
import { currentSession } from "./session";
import { workspaceZone } from "./time-zone";

export type ShellMember = {
  email: string;
  name: string;
  roleName: string;
  theme: string | null;
  /** Address of the profile picture, or null. */
  picture: string | null;
};
export type ShellContext = {
  member: ShellMember;
  apps: ShellApp[];
  /** The app chosen in the app switcher on an earlier visit, or empty for all of them. */
  chosenApp: string;
  /** How this member adds an app: by its name, elsewhere (the repository says which there are), or null for not at all. */
  addApp: "by-name" | "elsewhere" | null;
  csrfToken: string;
  timeZone: string;
  /** Nobody has chosen the time zone yet, so nothing can be scheduled. */
  zoneMissing: boolean;
  /** May set up the workspace now, which includes choosing the time zone. */
  canSetUp: boolean;
  /** The pages this member sees: from the previewed role while previewing. */
  visibleHrefs: string[];
  /** Name of the role being previewed, or null. */
  previewRoleName: string | null;
  /** True when the member may start a preview (they hold "manage roles" as themselves). */
  canPreview: boolean;
  /** Where the assistant's answers come from, or null for a member who may not use AI writing help. */
  assistant: AiUse | null;
  /** May add images and videos to Files. */
  canUpload: boolean;
  /** The browser tests need the short messages to stay a while. Never on a public Studio, which refuses the setting. */
  slowMessages: boolean;
};

/**
 * What the shell needs to draw itself, or null without a live session.
 * The apps are the site's apps (apps table, filled from the registry by task 10.2) the member's scope allows.
 */
export async function findShellContext(): Promise<ShellContext | null> {
  const session = await currentSession();
  if (!session) return null;
  const zone = await workspaceZone();
  const permissions = effectivePermissions(session);
  // The same two conditions as POST /api/apps, which checks them again.
  const apps = await listAppOptions(db(), session.member.appScope);
  const mayAddApps = permissions.includes("workspace.apps") && session.member.appScope === null;
  return {
    member: {
      email: session.member.email,
      name: session.member.name,
      roleName: session.role.name,
      theme: session.member.theme,
      picture: ownPictureUrl(session.member.image),
    },
    apps,
    chosenApp: await chosenApp(undefined, apps),
    addApp: mayAddApps ? ((await keptInStudio(db())) ? "by-name" : "elsewhere") : null,
    csrfToken: csrfTokenFor(session.session.csrfSecret),
    timeZone: zone.zone,
    zoneMissing: !zone.chosen,
    visibleHrefs: visibleHrefs(permissions),
    previewRoleName: session.preview?.name ?? null,
    canSetUp: !session.preview && session.role.permissions.includes("workspace.setup"),
    canUpload: !session.preview && permissions.includes("blog.upload"),
    slowMessages: config().MOCK_PROVIDERS,
    canPreview: session.role.permissions.includes("workspace.roles"),
    // A preview only reads, and every message is stored.
    assistant: !session.preview && permissions.includes("ai.use") ? await aiUse(aiDeps(), session) : null,
  };
}

/** The same for the signed-in pages: without a live session the visitor is sent to sign-in. */
export async function getShellContext(): Promise<ShellContext> {
  return (await findShellContext()) ?? redirect("/sign-in");
}
