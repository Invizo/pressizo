import { effectivePermissions, type GuardSession } from "@studio/core/rbac/authorize";

/** Thrown by analytics reads for a member without "view analytics". Pages and routes check the guard first; this is the second lock. */
export class AnalyticsDenied extends Error {
  constructor() {
    super("Viewing analytics needs the View analytics permission.");
    this.name = "AnalyticsDenied";
  }
}

export const mayViewAnalytics = (session: GuardSession) =>
  effectivePermissions(session).includes("workspace.analytics");

export function requireAnalytics(session: GuardSession): void {
  if (!mayViewAnalytics(session)) throw new AnalyticsDenied();
}
