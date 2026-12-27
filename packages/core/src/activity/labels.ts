/** Plain words for the action codes in the activity log. An unknown code is shown readable, never hidden. */
const LABELS: Record<string, string> = {
  "signin.succeeded": "signed in",
  "signin.failed": "failed to sign in",
  "signin.code_requested": "asked for a sign-in code",
  "signin.code_refused": "was refused a sign-in code",
  "signin.lockout": "was locked out of sign-in",
  "signin.signed_out": "signed out",
  "signin.session_revoked": "signed a browser out",
  "signin.recovery_code_issued": "had a recovery code issued",
  "signin.reset_requested": "asked for a code to set a new password",
  "register.requested": "asked for an account",
  "register.confirmed": "created an account",
  "access.refused": "was refused",
  "credentials.saved": "changed the setup of",
  "credentials.cleared": "cleared the setup of",
  "backup.settings_changed": "changed the backup settings",
  "backup.started": "started a backup",
  "backup.deleted": "deleted a backup",
  "backup.downloaded": "downloaded a backup",
  "backup.storage_added": "added a storage for backups",
  "backup.storage_changed": "changed a storage for backups",
  "backup.storage_removed": "removed a storage for backups",
  "backup.import_requested": "asked to import a backup",
  "backup.imported": "imported a backup",
  "role.created": "created a role",
  "role.updated": "changed a role",
  "role.deleted": "deleted a role",
  "role.preview_started": "started a role preview",
  "role.preview_ended": "ended a role preview",
  "ai.connected": "connected their own AI key",
  "ai.disconnected": "removed their own AI key",
  "ai.model_changed": "changed the AI writing model",
  "ai.image_model_changed": "changed the AI picture model",
  "member.name_changed": "changed their name",
  "member.email_change_requested": "asked to change their email address",
  "member.email_change_failed": "entered a wrong code for a new email address",
  "member.email_changed": "changed their email address",
  "member.password_set": "set a password",
  "member.password_changed": "changed their password",
  "member.picture_changed": "changed their profile picture",
  "member.picture_removed": "removed their profile picture",
  "invite.sent": "invited someone",
  "invite.resent": "resent an invite",
  "invite.revoked": "revoked an invite",
  "invite.accepted": "accepted an invite",
  "invite.code_requested": "asked for a code to accept an invite",
  "invite.code_failed": "entered a wrong invite code",
  "member.approved": "let someone join",
  "member.declined": "declined someone who wanted to join",
  "member.access_changed": "changed what a member may do",
  "member.suspended": "suspended a member",
  "member.restored": "restored a member",
  "member.removed": "removed a member",
  "member.owner_created": "created the first Owner",
  "post.made_visible": "made a post visible",
  "post.created": "started a post",
  "post.took_github_version": "took GitHub's version of a post after a conflict",
  "post.saved": "saved a post to GitHub",
  "post.moved": "moved a post to another app",
  "post.sent_for_review": "sent a post for review",
  "post.approved": "approved a post",
  "post.sent_back": "sent a post back to its author",
  "post.taken_back": "took a post back from review",
  "post.made_hidden": "made a post hidden again",
  "post.scheduled": "scheduled a post",
  "post.schedule_cancelled": "cancelled a post's schedule",
  "post.publish_failed": "could not make a scheduled post visible",
  "post.restored": "restored an older version of a post",
  "post.deleted": "deleted a post",
  "activity.exported": "downloaded the activity log as CSV",
  "network.setup_changed": "changed a social network's setup",
  "network.setup_cleared": "removed a social network's setup",
  "account.connected": "connected a social account",
  "account.connect_cancelled": "cancelled connecting a social account",
  "account.links_changed": "changed which apps a social account is linked to",
  "account.reconnect_needed": "lost access to a social account (reconnect needed)",
  "account.reconnected": "reconnected a social account",
  "account.disconnected": "disconnected a social account",
  "account.slots_changed": "changed the posting times of a social account",
  "account.queue_paused": "paused the queue of a social account",
  "account.queue_resumed": "resumed the queue of a social account",
  "social.rescheduled": "moved a social post to another time",
  "social.back_to_drafts": "moved a social post back to drafts",
  "idea.created": "saved an idea in the content plan",
  "idea.updated": "changed an idea in the content plan",
  "idea.deleted": "deleted an idea from the content plan",
  "idea.converted": "turned an idea into a post",
  "autopilot.on": "switched on Autopilot, or changed how it works",
  "autopilot.off": "switched off Autopilot",
  "autopilot.written": "had Autopilot write a social post",
  "skill.created": "added a writing skill",
  "skill.updated": "changed a writing skill",
  "skill.deleted": "deleted a writing skill",
  "social.created": "started a social post",
  "social.draft_deleted": "deleted a social draft",
  "social.scheduled": "scheduled a social post",
  "social.submitted": "sent a social post for approval",
  "social.approved": "approved a social post",
  "social.sent_back": "sent a social post back with a note",
  "social.publish_now": "sent a social post now",
  "social.delivery_published": "published a social post to an account",
  "social.delivery_failed": "could not publish a social post to an account",
  "social.delivery_missed": "did not publish a social post because it was more than 6 hours late",
  "social.delivery_retried": "retried a social post for an account",
  "social.comment_published": "added the first comment under a social post",
  "social.comment_failed": "could not add the first comment under a social post",
  "social.comment_retried": "retried the first comment of a social post",
  "social.delivery_paused": "paused a social post because an account needs reconnecting",
  "tools.settings_changed": "changed who may connect tools",
  "workspace.time_zone_changed": "changed the time zone of the Studio",
  "tools.connection_created": "created a connection for tools",
  "tools.connection_changed": "changed a connection for tools",
  "tools.connection_paused": "paused a connection for tools",
  "tools.connection_resumed": "resumed a connection for tools",
  "tools.connection_ended": "ended a connection for tools",
  "tools.token_created": "created an access token",
  "tools.token_first_used": "used an access token for the first time",
  "tools.token_revoked": "ended an access token",
  "tools.app_connected": "connected an app",
  "tools.app_first_used": "used a connected app for the first time",
  "tools.app_ended": "ended a connected app",
  "website.key_created": "created a key for a website",
  "website.key_ended": "ended the key of a website",
  "website.paused": "paused website access",
  "website.resumed": "resumed website access",
  "github.app_created": "created the GitHub App for the Studio (setup values stored)",
  "github.app_removed": "removed the stored GitHub App setup",
  "github.connected": "connected GitHub to a repository",
  "github.branch_changed": "changed the GitHub branch",
  "github.apps_refreshed": "refreshed the app list from the site",
  "github.posts_imported": "imported posts from the repository",
  "media.uploaded": "uploaded a file",
  "media.described": "changed a file's description",
  "media.deleted": "deleted a file",
  "media.blog_copy": "made a smaller copy of an image for the blog",
  "app.blog_toggled": "switched the blog on or off for an app",
  "app.social_toggled": "switched social posting on or off for an app",
  "site.setup_changed": "changed the setup of the site",
  "github.disconnected": "disconnected GitHub",
  "posts.storage_changed": "changed where posts are kept",
  "app.added": "added an app",
  "app.removed": "removed an app",
  "github.connection_lost": "lost the GitHub connection (App uninstalled, suspended or access removed)",
  "github.connection_restored": "has the GitHub connection back",
  "github.installation_added": "added a GitHub account that waits for approval",
  "github.installation_approved": "approved a GitHub account for the Studio",
  "github.installation_declined": "declined a GitHub account",
  "github.installation_removed": "removed a GitHub account from the Studio",
  "github.installation_uninstalled": "lost a GitHub account (App uninstalled there)",
  "github.installation_suspended": "lost access to a GitHub account (App suspended there)",
  "github.installation_unsuspended": "has access to a GitHub account again (App no longer suspended)",
};

/** What a switch entry says once the stored value is known. The codes keep their neutral words in LABELS for the filter. */
const SWITCHES: Record<string, (on: boolean) => string> = {
  "app.blog_toggled": (on) => `turned the blog ${on ? "on" : "off"} for an app`,
  "app.social_toggled": (on) => `turned social posting ${on ? "on" : "off"} for an app`,
};

export function describeAction(action: string, details?: unknown): string {
  const on = (details as { on?: unknown } | null | undefined)?.on;
  if (typeof on === "boolean" && SWITCHES[action]) return SWITCHES[action](on);
  const provider = (details as { provider?: unknown } | null | undefined)?.provider;
  if (action.startsWith("ai.") && typeof provider === "string" && LABELS[action])
    return `${LABELS[action]} for ${provider}`;
  return LABELS[action] ?? action.replace(/[._]/g, " ");
}

/** An entry as a sentence: the words, then what it was done to. */
export function describeEntry(entry: { action: string; details: unknown; targetLabel: string | null }): {
  words: string;
  target: string | null;
} {
  const words = describeAction(entry.action, entry.details);
  if (!entry.targetLabel) return { words, target: null };
  const target = entry.targetLabel;
  return words.endsWith(" for an app")
    ? { words: words.slice(0, -" an app".length), target }
    : { words: `${words}:`, target };
}

export const knownActionLabels = LABELS;

/** "Claude, over MCP" for an entry that a connected tool caused; null for everything done in the Studio itself. */
export function describeVia(details: unknown): string | null {
  const via = (details as { via?: { kind?: unknown; name?: unknown } } | null)?.via;
  if (!via || typeof via.name !== "string") return null;
  return `${via.name}, over ${via.kind === "mcp" ? "MCP" : "the API"}`;
}
