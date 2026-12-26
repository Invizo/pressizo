/** What an entry holds about who acted, plus the name its member has today. */
export type ActorFacts = {
  action: string;
  memberId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  /** Looked up when the entry is read; null when the entry points to no member, or to one that is gone. */
  memberName: string | null;
};

/** What people do before they have a session. Without a member, these come from a stranger, not from the Studio. */
const BEFORE_SIGN_IN = new Set([
  "signin.failed",
  "signin.code_requested",
  "signin.code_refused",
  "signin.lockout",
  "signin.reset_requested",
  "register.requested",
  "invite.code_requested",
  "invite.code_failed",
  "access.refused",
]);

/** The request had no session and matched no member. The stored email is then only the address someone typed. */
export function isSignedOut(entry: Pick<ActorFacts, "action" | "memberId">): boolean {
  return entry.memberId === null && BEFORE_SIGN_IN.has(entry.action);
}

/** Who an entry names. Stored entries never change, so an older one without a name is looked up here. */
export function actorName(entry: ActorFacts): string {
  if (isSignedOut(entry)) return "Someone not signed in";
  const known = entry.actorName || entry.memberName || entry.actorEmail;
  if (known) return known;
  return entry.memberId ? "A removed member" : "The Studio";
}
