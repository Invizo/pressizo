import { describe, expect, it } from "vitest";
import { actorName, isSignedOut, type ActorFacts } from "./actor";
import { knownActionLabels } from "./labels";

const ID = "0b5f6a52-6f0c-4b9a-9a55-0f7a3c1d2e3f";
const entry = (over: Partial<ActorFacts>): ActorFacts => ({
  action: "post.saved",
  memberId: null,
  actorName: null,
  actorEmail: null,
  memberName: null,
  ...over,
});

const words = (text: string) => text.trim().split(/\s+/);

/**
 * Every action code, placed by who acted when the entry points to no member. A new code fails the test below until it
 * stands in one of these two lists.
 */
const SIGNED_OUT = words(`
  signin.failed signin.code_requested signin.code_refused signin.lockout signin.reset_requested register.requested
  invite.code_requested invite.code_failed access.refused
`);
const STUDIO = words(`
  signin.succeeded signin.signed_out signin.session_revoked signin.recovery_code_issued
  credentials.saved credentials.cleared
  role.created role.updated role.deleted role.preview_started role.preview_ended
  ai.connected ai.disconnected ai.shared ai.unshared ai.model_changed ai.image_model_changed
  invite.sent invite.resent invite.revoked invite.accepted
  member.suspended member.restored member.removed member.owner_created
  register.confirmed member.approved member.declined member.access_changed
  member.password_set member.password_changed member.picture_changed member.picture_removed
  member.name_changed member.bio_changed member.email_change_requested member.email_change_failed member.email_changed
  post.made_visible post.created post.took_github_version post.saved post.moved post.sent_for_review post.approved post.sent_back
  post.taken_back post.author_changed
  post.made_hidden post.scheduled post.schedule_cancelled post.publish_failed post.restored post.deleted
  activity.exported
  network.setup_changed network.setup_cleared
  site.setup_changed workspace.name_changed workspace.time_zone_changed
  account.connected account.connect_cancelled account.links_changed account.reconnect_needed account.reconnected
  account.disconnected account.slots_changed account.queue_paused account.queue_resumed
  social.rescheduled social.back_to_drafts social.created social.draft_deleted social.scheduled social.submitted
  social.approved social.sent_back social.publish_now social.delivery_published social.delivery_failed
  social.delivery_missed social.delivery_retried social.delivery_paused
  social.comment_published social.comment_failed social.comment_retried
  social.thread_published social.thread_failed social.shared social.share_ended
  idea.created idea.updated idea.deleted idea.converted
  autopilot.on autopilot.off autopilot.written
  skill.created skill.updated skill.deleted
  doc.created doc.changed doc.moved doc.kept_private doc.shared doc.locked doc.unlocked doc.deleted doc.restored
  doc.version_restored doc.column_deleted doc.column_turned doc.column_restored doc.template_saved doc.template_deleted doc.to_post
  project.created project.changed project.archived project.unarchived
  task.created task.done task.deleted task.restored
  tools.settings_changed tools.token_created tools.token_first_used tools.token_revoked tools.app_connected
  tools.app_first_used tools.app_given_more tools.app_ended
  tools.connection_created tools.connection_changed tools.connection_paused tools.connection_resumed
  tools.connection_ended
  website.key_created website.key_ended website.paused website.resumed app.removed
  github.app_created github.app_removed github.connected github.branch_changed github.apps_refreshed
  github.posts_imported github.disconnected github.connection_lost github.connection_restored
  github.installation_added github.installation_approved github.installation_declined github.installation_removed
  github.installation_uninstalled github.installation_suspended github.installation_unsuspended
  media.uploaded media.described media.deleted media.blog_copy
  app.blog_toggled app.social_toggled app.authors_toggled app.added app.renamed posts.storage_changed
  app.category_added app.category_renamed app.category_removed app.tag_added app.tag_renamed app.tag_removed
  backup.settings_changed backup.started backup.deleted backup.downloaded
  backup.storage_added backup.storage_changed backup.storage_removed backup.import_requested backup.imported
`);

describe("who acted", () => {
  it("uses the name stored with the entry first", () => {
    const stored = { memberId: ID, actorName: "Ada", actorEmail: "ada@example.com" };
    expect(actorName(entry({ ...stored, memberName: "Ada Lovelace" }))).toBe("Ada");
  });

  it("looks up the member of an older entry that stored no name", () => {
    expect(actorName(entry({ memberId: ID, memberName: "Ada" }))).toBe("Ada");
    expect(actorName(entry({ memberId: ID, memberName: "Ada", actorEmail: "ada@example.com" }))).toBe("Ada");
  });

  it("falls back to the stored email, for a member without a name too", () => {
    expect(actorName(entry({ memberId: ID, actorEmail: "ada@example.com" }))).toBe("ada@example.com");
  });

  it("says so when the member is gone", () => {
    expect(actorName(entry({ memberId: ID }))).toBe("A removed member");
  });

  it("names nobody for a sign-in with an address that is not a member", () => {
    const failed = entry({ action: "signin.failed", actorEmail: "stranger@example.com" });
    expect(actorName(failed)).toBe("Someone not signed in");
    expect(isSignedOut(failed)).toBe(true);
  });

  it("names the Studio for the work it does by itself", () => {
    const published = entry({ action: "social.delivery_published" });
    expect(actorName(published)).toBe("The Studio");
    expect(isSignedOut(published)).toBe(false);
  });

  it("places every action code", () => {
    expect([...SIGNED_OUT, ...STUDIO].sort()).toEqual(Object.keys(knownActionLabels).sort());
    for (const action of SIGNED_OUT) expect(actorName(entry({ action }))).toBe("Someone not signed in");
    for (const action of STUDIO) expect(actorName(entry({ action }))).toBe("The Studio");
  });
});
