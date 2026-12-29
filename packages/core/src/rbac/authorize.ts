import { isPermission, type Permission } from "./permissions";

/** What the guard needs to know about a signed-in member. `ResolvedSession` (auth/sessions.ts) satisfies it. */
export type GuardSession = {
  member: { id: string; email: string; name: string; appScope: string[] | null };
  role: { id: string; key: string | null; name: string; permissions: string[] };
  /** Set while the member previews the Studio as another role. */
  preview?: { id: string; key: string | null; name: string; permissions: string[] } | null;
  /** A connected tool acts for the member. It never gets what they keep for themselves. */
  tool?: boolean;
};

export type AuthorizeOptions = {
  /** The app slug the row or action belongs to. Leave out for workspace-level checks. */
  app?: string | null;
  /** True when the request changes data. Defaults to true unless the permission is a view permission. */
  mutation?: boolean;
  /** Check the member's own role, ignoring a preview (only for starting and leaving a preview). */
  realRole?: boolean;
};

export type Refusal = {
  ok: false;
  status: 401 | 403 | 404;
  code: "signed_out" | "forbidden" | "preview_read_only" | "not_found";
  message: string;
};
export type AuthorizeResult = { ok: true } | Refusal;

export const GUARD_MESSAGES = {
  signedOut: "You are signed out. Sign in again.",
  forbidden: "Your role does not allow this.",
  notFound: "That was not found.",
  previewReadOnly: (roleName: string) => `Previewing as ${roleName}. Nothing can be changed in a preview.`,
} as const;

const READ_PERMISSIONS: readonly Permission[] = ["blog.view", "workspace.activity", "workspace.analytics"];

export function isReadPermission(permission: Permission): boolean {
  return READ_PERMISSIONS.includes(permission);
}

/** The permissions in force for this request: the previewed role's while previewing, else the member's role. */
export function effectivePermissions(session: GuardSession): readonly string[] {
  return (session.preview ?? session.role).permissions;
}

/** Whether the member's app scope reaches an app. A scope of null means every app. */
export function inAppScope(session: GuardSession, app: string): boolean {
  const scope = session.member.appScope;
  return scope === null || scope.includes(app);
}

/**
 * THE guard. Every route, server action, job trigger and download calls this (or a wrapper
 * that calls it) before doing anything. Hidden controls are never a guard.
 *
 * 401 no session; 403 the role lacks the permission (or a preview, which is read-only);
 * 404 the row belongs to an app outside the member's scope, so its existence is not revealed.
 * Permission is checked before scope, so a 403 never depends on whether the row exists.
 */
export function authorize(
  session: GuardSession | null | undefined,
  permission: Permission,
  options: AuthorizeOptions = {},
): AuthorizeResult {
  if (!session) {
    return { ok: false, status: 401, code: "signed_out", message: GUARD_MESSAGES.signedOut };
  }
  if (!isPermission(permission)) {
    // A typo in a permission key must fail closed.
    return { ok: false, status: 403, code: "forbidden", message: GUARD_MESSAGES.forbidden };
  }
  const mutation = options.mutation ?? !isReadPermission(permission);
  const previewing = !options.realRole && session.preview;
  if (previewing && mutation) {
    return {
      ok: false,
      status: 403,
      code: "preview_read_only",
      message: GUARD_MESSAGES.previewReadOnly(previewing.name),
    };
  }
  const held = options.realRole ? session.role.permissions : effectivePermissions(session);
  if (!held.includes(permission)) {
    return { ok: false, status: 403, code: "forbidden", message: GUARD_MESSAGES.forbidden };
  }
  if (options.app != null && !inAppScope(session, options.app)) {
    return { ok: false, status: 404, code: "not_found", message: GUARD_MESSAGES.notFound };
  }
  return { ok: true };
}
