/**
 * Database schema. Background jobs live in the `pgboss` schema, which pg-boss creates and
 * migrates itself; they are not defined here.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  json,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const at = (name: string) => timestamp(name, { withTimezone: true });

// People and access

/** "pending": registered by themselves and not let in yet. They have no role and no session. */
export const memberStatus = pgEnum("member_status", ["active", "suspended", "removed", "pending"]);

export const roles = pgTable("roles", {
  id: id(),
  /** Stable key for built-in roles (owner, admin, ...); null for custom roles. */
  builtInKey: text("built_in_key").unique(),
  name: text("name").notNull().unique(),
  permissions: text("permissions")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  /** null means the role reaches every app; otherwise the app slugs it is limited to. Effective scope is the intersection with the member's own. */
  appScope: text("app_scope").array(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Everyone with a place in the Studio. Better Auth uses this table as its `user` (auth/better-auth.ts). */
export const members = pgTable(
  "members",
  {
    id: id(),
    email: text("email").notNull(),
    /** True once a code mailed to the address was entered. Only a registration can have it false. */
    emailVerified: boolean("email_verified").notNull().default(false),
    name: text("name").notNull().default(""),
    /** Storage key of the profile picture, or null for initials. */
    image: text("image"),
    /** What the member says about themselves as an author. Websites with Author names on show it, with the picture. */
    bio: text("bio").notNull().default(""),
    /** null only for a registration that waits, or was declined. */
    roleId: uuid("role_id").references(() => roles.id),
    /** null means all apps; otherwise the app slugs this member may work on. */
    appScope: text("app_scope").array(),
    status: memberStatus("status").notNull().default("active"),
    /** light, dark or system; null until the member chooses (the browser's own choice applies). */
    theme: text("theme"),
    /** What this member does not see in the Calendar (calendar/extras.ts): tasks, until they switch them on. */
    calendarHides: text("calendar_hides")
      .array()
      .notNull()
      .default(sql`'{tasks}'::text[]`),
    lastSignInAt: at("last_sign_in_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("members_email_key").on(sql`lower(${t.email})`),
    check("members_email_lowercase", sql`${t.email} = lower(${t.email})`),
    // Compared as text: a migration cannot use an enum value it adds itself.
    check(
      "members_role_required",
      sql`${t.roleId} is not null or ${t.status}::text in ('pending', 'removed')`,
    ),
  ],
);

/** How a member can sign in besides an emailed code: one row with a hashed password. Better Auth's `account`. */
export const accounts = pgTable(
  "accounts",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    /** scrypt, from Better Auth. Never leaves the server. */
    password: text("password"),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: at("access_token_expires_at"),
    refreshTokenExpiresAt: at("refresh_token_expires_at"),
    scope: text("scope"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("accounts_provider_account_key").on(t.providerId, t.accountId),
    index("accounts_member_idx").on(t.memberId),
  ],
);

/** Emailed codes, stored as a keyed hash with the number of wrong entries. Better Auth's `verification`. */
export const verifications = pgTable(
  "verifications",
  {
    id: id(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: at("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

export const inviteStatus = pgEnum("invite_status", ["pending", "accepted", "revoked"]);

export const invites = pgTable(
  "invites",
  {
    id: id(),
    email: text("email").notNull(),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id),
    appScope: text("app_scope").array(),
    tokenHash: text("token_hash").notNull().unique(),
    status: inviteStatus("status").notNull().default("pending"),
    invitedBy: uuid("invited_by").references(() => members.id),
    expiresAt: at("expires_at").notNull(),
    acceptedAt: at("accepted_at"),
    createdAt: createdAt(),
  },
  (t) => [index("invites_email_idx").on(t.email)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    tokenHash: text("token_hash").notNull().unique(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    csrfSecret: text("csrf_secret").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    /** Role preview (read-only): the role being previewed, if any. */
    previewRoleId: uuid("preview_role_id").references(() => roles.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    lastUsedAt: at("last_used_at").notNull().defaultNow(),
    expiresAt: at("expires_at").notNull(),
    revokedAt: at("revoked_at"),
  },
  (t) => [index("sessions_member_idx").on(t.memberId)],
);

/** Not used since codes moved to `verifications`. Kept so the version before still runs after a rollback. */
export const signInCodes = pgTable(
  "sign_in_codes",
  {
    id: id(),
    email: text("email").notNull(),
    codeHash: text("code_hash").notNull(),
    /** Set when the code completes an invite rather than a normal sign-in. */
    inviteId: uuid("invite_id").references(() => invites.id, { onDelete: "cascade" }),
    wrongAttempts: integer("wrong_attempts").notNull().default(0),
    expiresAt: at("expires_at").notNull(),
    usedAt: at("used_at"),
    voidedAt: at("voided_at"),
    createdAt: createdAt(),
  },
  (t) => [index("sign_in_codes_email_idx").on(t.email, t.createdAt)],
);

/** A member's pending change of their own address: the code is mailed to the new one. Never usable to sign in. */
export const emailChanges = pgTable("email_changes", {
  memberId: uuid("member_id")
    .primaryKey()
    .references(() => members.id, { onDelete: "cascade" }),
  /** The session that asked. Only it can enter the code. */
  sessionId: uuid("session_id").notNull(),
  newEmail: text("new_email").notNull(),
  codeHash: text("code_hash").notNull(),
  wrongAttempts: integer("wrong_attempts").notNull().default(0),
  expiresAt: at("expires_at").notNull(),
  createdAt: createdAt(),
});

export const signInAttemptKind = pgEnum("sign_in_attempt_kind", ["code_requested", "code_failed"]);

/** Counters for request limits and lockouts; one row per event. */
export const signInAttempts = pgTable(
  "sign_in_attempts",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    email: text("email").notNull(),
    ip: text("ip"),
    kind: signInAttemptKind("kind").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("sign_in_attempts_email_idx").on(t.email, t.kind, t.createdAt),
    index("sign_in_attempts_ip_idx").on(t.ip, t.kind, t.createdAt),
  ],
);

export const signInLockouts = pgTable("sign_in_lockouts", {
  email: text("email").primaryKey(),
  lockedUntil: at("locked_until").notNull(),
  createdAt: createdAt(),
});

/** Fixed-window request counters for route rate limits; shared by every web instance. See rate-limit/limiter.ts. */
export const rateLimitCounters = pgTable(
  "rate_limit_counters",
  {
    bucket: text("bucket").notNull(),
    key: text("key").notNull(),
    windowStart: at("window_start").notNull(),
    hits: integer("hits").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.bucket, t.key, t.windowStart] })],
);

// Apps and the store repository

export const apps = pgTable("apps", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  blogEnabled: boolean("blog_enabled").notNull().default(false),
  socialEnabled: boolean("social_enabled").notNull().default(false),
  /** Whether the website API names the author of each post. Off until a member decides it. */
  showAuthors: boolean("show_authors").notNull().default(false),
  /** False when the app has disappeared from the site's registry and folders. */
  inSite: boolean("in_site").notNull().default(true),
  /** Set when a member took the app out of the Studio. The row stays: deleted posts, roles and Activity still name it. */
  removedAt: at("removed_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const termKind = pgEnum("term_kind", ["category", "tag"]);

/** The categories and tags of one app's website. Posts hold their own words, so a change here leaves them alone. */
export const appTerms = pgTable(
  "app_terms",
  {
    id: id(),
    appSlug: text("app_slug")
      .notNull()
      .references(() => apps.slug, { onDelete: "cascade" }),
    kind: termKind("kind").notNull(),
    name: text("name").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("app_terms_name_key").on(t.appSlug, t.kind, sql`lower(${t.name})`)],
);

export const repoStatus = pgEnum("repo_status", ["connected", "disconnected", "error"]);

/** At most one row: the connected store repository. */
export const repoConnection = pgTable(
  "repo_connection",
  {
    id: integer("id").primaryKey().default(1),
    installationId: text("installation_id").notNull(),
    owner: text("owner").notNull(),
    repo: text("repo").notNull(),
    branch: text("branch").notNull(),
    status: repoStatus("status").notNull().default("connected"),
    lastCheckedAt: at("last_checked_at"),
    lastError: text("last_error"),
    lastHeadSha: text("last_head_sha"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("repo_connection_single_row", sql`${t.id} = 1`)],
);

export const githubInstallationStatus = pgEnum("github_installation_status", ["pending", "approved"]);

/**
 * Installations of the Studio's GitHub App that a member proved access to on GitHub. The App is public, so anyone can
 * install it: only rows an Owner approved are read, listed or listened to. An uninstall deletes the row.
 */
export const githubInstallations = pgTable("github_installations", {
  installationId: text("installation_id").primaryKey(),
  accountLogin: text("account_login").notNull(),
  /** "Organization" or "User", in GitHub's words. Null when GitHub has not said yet. */
  accountType: text("account_type"),
  status: githubInstallationStatus("status").notNull().default("pending"),
  /** Set while the installation is suspended on GitHub. The approval stays. */
  suspendedAt: at("suspended_at"),
  addedBy: uuid("added_by").references(() => members.id, { onDelete: "set null" }),
  approvedBy: uuid("approved_by").references(() => members.id, { onDelete: "set null" }),
  approvedAt: at("approved_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// Blog posts

export const postStatus = pgEnum("post_status", ["hidden", "in_review", "scheduled", "visible", "failed"]);

export const posts = pgTable(
  "posts",
  {
    id: id(),
    appSlug: text("app_slug")
      .notNull()
      .references(() => apps.slug),
    slug: text("slug").notNull(),
    title: text("title").notNull().default(""),
    description: text("description").notNull().default(""),
    date: date("date").notNull(),
    cover: text("cover"),
    coverAlt: text("cover_alt"),
    body: text("body").notNull().default(""),
    status: postStatus("status").notNull().default("hidden"),
    /** Kept in the Studio only; never written to the site's frontmatter. */
    seoTitle: text("seo_title"),
    canonicalUrl: text("canonical_url"),
    /** What the SEO checks of the editor look for. No website gets it. */
    focusKeyword: text("focus_keyword"),
    /** JSON-LD for search engines, checked before a save. Websites get it as data (website/http.ts). */
    schemaMarkup: text("schema_markup"),
    /** The writer wants a table of contents before the first H2 heading. */
    showContents: boolean("show_contents").notNull().default(false),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** A word from the main website's list. Kept in the Studio only. */
    category: text("category"),
    authorId: uuid("author_id").references(() => members.id, { onDelete: "set null" }),
    /** Copied at creation so the name survives member removal. */
    authorName: text("author_name").notNull().default(""),
    /** Blob SHA of the file as last read from GitHub; saves are made against it. */
    fileSha: text("file_sha"),
    /** The frontmatter of that file, word for word, so a save can leave alone what the Studio does not know. */
    frontMatter: text("front_matter"),
    lastCommitSha: text("last_commit_sha"),
    scheduledAt: at("scheduled_at"),
    reviewNote: text("review_note"),
    lastError: text("last_error"),
    /** The web request that scheduled this post; the worker logs the publish with it. */
    requestId: text("request_id"),
    /** Unsaved editor text (autosave), not yet committed. */
    draftBody: text("draft_body"),
    draftFields: jsonb("draft_fields"),
    autosavedAt: at("autosaved_at"),
    /** When readers of the published post last got something new (blog/updated.ts); null before the first time. */
    contentUpdatedAt: at("content_updated_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: at("deleted_at"),
  },
  (t) => [
    uniqueIndex("posts_app_slug_key")
      .on(t.appSlug, t.slug)
      .where(sql`${t.deletedAt} is null`),
    index("posts_status_idx").on(t.appSlug, t.status),
  ],
);

/** The other websites a post is on, and what differs there. `posts.appSlug` is the main website and has no row here. */
export const postSites = pgTable(
  "post_sites",
  {
    id: id(),
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    appSlug: text("app_slug")
      .notNull()
      .references(() => apps.slug),
    slug: text("slug").notNull(),
    category: text("category"),
    tags: text("tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    date: date("date").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("post_sites_post_app_key").on(t.postId, t.appSlug),
    index("post_sites_app_slug_idx").on(t.appSlug, t.slug),
  ],
);

/** Cache of each post file's Git history. */
export const postRevisions = pgTable(
  "post_revisions",
  {
    id: id(),
    postId: uuid("post_id")
      .notNull()
      .references(() => posts.id, { onDelete: "cascade" }),
    commitSha: text("commit_sha").notNull(),
    message: text("message").notNull(),
    authorName: text("author_name").notNull(),
    authorEmail: text("author_email"),
    committedAt: at("committed_at").notNull(),
  },
  (t) => [uniqueIndex("post_revisions_post_commit_key").on(t.postId, t.commitSha)],
);

/**
 * Every version of a post that is kept in the Studio instead of on GitHub, as the file it would be there. The newest row
 * of a path is the post now; a row without text says that it was deleted.
 */
export const postVersions = pgTable(
  "post_versions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    path: text("path").notNull(),
    /** Hash of the text; null for a deletion. */
    sha: text("sha"),
    text: text("text"),
    /** Names the change. One change may touch two paths, for example a new address. */
    changeId: text("change_id").notNull(),
    message: text("message").notNull(),
    authorName: text("author_name").notNull().default(""),
    authorEmail: text("author_email"),
    /** Copied when posts moved from GitHub into the Studio, so nobody changed anything with it. */
    takenOver: boolean("taken_over").notNull().default(false),
    at: at("at").notNull().defaultNow(),
  },
  (t) => [index("post_versions_path_idx").on(t.path, t.id), index("post_versions_change_idx").on(t.changeId)],
);

// Media

export const media = pgTable(
  "media",
  {
    id: id(),
    /** null: a shared file, for the posts of every app. */
    appSlug: text("app_slug").references(() => apps.slug),
    storageKey: text("storage_key").notNull().unique(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width"),
    height: integer("height"),
    durationSeconds: integer("duration_seconds"),
    description: text("description").notNull().default(""),
    /** Set when this file is a resized copy of another. */
    sourceMediaId: uuid("source_media_id"),
    uploadedBy: uuid("uploaded_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    deletedAt: at("deleted_at"),
  },
  (t) => [index("media_app_idx").on(t.appSlug)],
);

// Social accounts

export const networkId = pgEnum("network_id", [
  "x",
  "linkedin",
  "bluesky",
  "facebook",
  "instagram",
  "threads",
  "youtube",
]);

export const accountStatus = pgEnum("account_status", ["connected", "reconnect_needed", "disconnected"]);

export const socialAccounts = pgTable(
  "social_accounts",
  {
    id: id(),
    network: networkId("network").notNull(),
    /** LinkedIn profile or company page, Facebook Page, YouTube channel, and so on. */
    targetKind: text("target_kind").notNull(),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    handle: text("handle"),
    pictureUrl: text("picture_url"),
    status: accountStatus("status").notNull().default("connected"),
    /** Encrypted with encryptSecret(); never sent to the browser. */
    credentialsEnc: text("credentials_enc"),
    tokenExpiresAt: at("token_expires_at"),
    scopes: text("scopes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Linked to the whole company rather than (or as well as) specific apps. */
    company: boolean("company").notNull().default(false),
    queuePaused: boolean("queue_paused").notNull().default(false),
    /** Daily posting slots as HH:MM in the workspace time zone; null uses the workspace default. */
    slots: text("slots").array(),
    connectedBy: uuid("connected_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("social_accounts_network_external_key").on(t.network, t.externalId)],
);

export const socialAccountApps = pgTable(
  "social_account_apps",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => socialAccounts.id, { onDelete: "cascade" }),
    appSlug: text("app_slug")
      .notNull()
      .references(() => apps.slug, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.appSlug] })],
);

/** Short-lived OAuth state for connecting an account. */
export const oauthStates = pgTable("oauth_states", {
  state: text("state").primaryKey(),
  network: networkId("network").notNull(),
  memberId: uuid("member_id")
    .notNull()
    .references(() => members.id, { onDelete: "cascade" }),
  /** The browser session that started the connection; the callback must arrive on the same session. */
  sessionId: uuid("session_id")
    .notNull()
    .references(() => sessions.id, { onDelete: "cascade" }),
  codeVerifierEnc: text("code_verifier_enc"),
  expiresAt: at("expires_at").notNull(),
  createdAt: createdAt(),
});

/** Targets found after a successful sign-in, waiting for the member to choose. Encrypted; deleted on choice or expiry. */
export const pendingConnections = pgTable("pending_connections", {
  id: id(),
  network: networkId("network").notNull(),
  memberId: uuid("member_id")
    .notNull()
    .references(() => members.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id")
    .notNull()
    .references(() => sessions.id, { onDelete: "cascade" }),
  /** Encrypted JSON: the targets with their credentials. */
  targetsEnc: text("targets_enc").notNull(),
  expiresAt: at("expires_at").notNull(),
  createdAt: createdAt(),
});

// Social posts

export const socialPostStatus = pgEnum("social_post_status", [
  "draft",
  "waiting_approval",
  "queued",
  "publishing",
  "published",
  "partly_failed",
  "failed",
  "missed",
]);

export const socialPosts = pgTable(
  "social_posts",
  {
    id: id(),
    mainText: text("main_text").notNull().default(""),
    link: text("link"),
    /** Added under the post by the same account right after it is published, on networks that allow it. */
    firstComment: text("first_comment"),
    /** Send the link, and addresses in the first comment, as short links of this Studio that count clicks. */
    shortLinks: boolean("short_links").notNull().default(false),
    mediaIds: uuid("media_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** Per-network overrides: { x: { text, thread }, youtube: { text, title }, instagram: { leaveOut } }. */
    variants: jsonb("variants")
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: socialPostStatus("status").notNull().default("draft"),
    scheduledAt: at("scheduled_at"),
    authorId: uuid("author_id").references(() => members.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull().default(""),
    approvedBy: uuid("approved_by").references(() => members.id, { onDelete: "set null" }),
    reviewNote: text("review_note"),
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("social_posts_status_idx").on(t.status, t.scheduledAt)],
);

export const deliveryStatus = pgEnum("delivery_status", [
  "pending",
  "paused",
  "sending",
  "published",
  "failed",
  "missed",
]);

export const commentStatus = pgEnum("comment_status", ["waiting", "sending", "published", "failed"]);

/** One row per (social post, account): what was sent where. */
export const socialDeliveries = pgTable(
  "social_deliveries",
  {
    id: id(),
    socialPostId: uuid("social_post_id")
      .notNull()
      .references(() => socialPosts.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => socialAccounts.id),
    status: deliveryStatus("status").notNull().default("pending"),
    /** Written before calling the network, so a crash can be detected and checked. */
    attemptId: uuid("attempt_id"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: at("next_attempt_at"),
    remoteId: text("remote_id"),
    remoteUrl: text("remote_url"),
    errorKind: text("error_kind"),
    lastError: text("last_error"),
    publishedAt: at("published_at"),
    lateBySeconds: integer("late_by_seconds"),
    /** The web request that queued this delivery; the worker logs with it, so one ID follows a publish (see logging/context.ts). */
    requestId: text("request_id"),
    /** The first comment has a course of its own: it never changes the delivery's or the post's status. */
    commentStatus: commentStatus("comment_status"),
    commentAttemptId: uuid("comment_attempt_id"),
    commentAttempts: integer("comment_attempts").notNull().default(0),
    /** While waiting: when to try. While sending: when the attempt began. */
    commentAt: at("comment_at"),
    commentRemoteId: text("comment_remote_id"),
    commentError: text("comment_error"),
    /** The further parts of a thread that are out already, in order. They are sent before the first comment, on its course. */
    threadIds: text("thread_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("social_deliveries_post_account_key").on(t.socialPostId, t.accountId),
    index("social_deliveries_status_idx").on(t.status),
    index("social_deliveries_comment_idx").on(t.commentStatus, t.commentAt),
  ],
);

/** A page that shows one social post to somebody without an account, for a while. Only the hash of its address is kept. */
export const postShares = pgTable(
  "post_shares",
  {
    id: id(),
    socialPostId: uuid("social_post_id")
      .notNull()
      .references(() => socialPosts.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    expiresAt: at("expires_at").notNull(),
    endedAt: at("ended_at"),
  },
  (t) => [index("post_shares_post_idx").on(t.socialPostId)],
);

/** What somebody said on that page. A note for the member who approves; it changes nothing on the post. */
export const postShareAnswers = pgTable(
  "post_share_answers",
  {
    id: id(),
    shareId: uuid("share_id")
      .notNull()
      .references(() => postShares.id, { onDelete: "cascade" }),
    socialPostId: uuid("social_post_id")
      .notNull()
      .references(() => socialPosts.id, { onDelete: "cascade" }),
    /** The name they typed. Nobody checked it. */
    name: text("name").notNull(),
    good: boolean("good").notNull(),
    note: text("note"),
    /** What the post said at that moment, as a hash, so an answer about an earlier version can be told apart. */
    contentHash: text("content_hash").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("post_share_answers_post_idx").on(t.socialPostId, t.createdAt)],
);

/** An address of this Studio that leads to one address of one published post, and counts how often it was opened. */
export const shortLinks = pgTable(
  "short_links",
  {
    id: id(),
    code: text("code").notNull().unique(),
    target: text("target").notNull(),
    /** Null once the post was deleted here: the link stays, because the published post still shows it. */
    deliveryId: uuid("delivery_id").references(() => socialDeliveries.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("short_links_delivery_target_key").on(t.deliveryId, t.target)],
);

/** Clicks per short link and hour. Nothing about the visitor is kept. */
export const shortLinkClicks = pgTable(
  "short_link_clicks",
  {
    linkId: uuid("link_id")
      .notNull()
      .references(() => shortLinks.id, { onDelete: "cascade" }),
    at: at("at").notNull(),
    clicks: integer("clicks").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.linkId, t.at] })],
);

// Content plan

/** What an idea or a writing skill is for. */
export const planKind = pgEnum("plan_kind", ["blog", "social", "both"]);

/** Instructions a person saved for AI writing help, for example a tone of voice. Used only when someone picks one. */
export const writingSkills = pgTable("writing_skills", {
  id: id(),
  name: text("name").notNull(),
  instructions: text("instructions").notNull(),
  kind: planKind("kind").notNull().default("both"),
  /** null: for every app. */
  appSlug: text("app_slug").references(() => apps.slug),
  createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const ideas = pgTable("ideas", {
  id: id(),
  text: text("text").notNull(),
  kind: planKind("kind").notNull().default("both"),
  skillId: uuid("skill_id").references(() => writingSkills.id, { onDelete: "set null" }),
  appSlug: text("app_slug").references(() => apps.slug),
  topics: text("topics")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  /** The day it is planned for, or the 1st of the month when no day is fixed (`plannedExact` false). */
  plannedOn: date("planned_on", { mode: "string" }),
  plannedExact: boolean("planned_exact").notNull().default(false),
  createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
  /** Who wrote it or changed it last. Autopilot publishes without approval only what they could publish so. */
  updatedBy: uuid("updated_by").references(() => members.id, { onDelete: "set null" }),
  postId: uuid("post_id").references(() => posts.id, { onDelete: "set null" }),
  socialPostId: uuid("social_post_id").references(() => socialPosts.id, { onDelete: "set null" }),
  /** The doc with its brief. */
  docId: uuid("doc_id").references((): AnyPgColumn => docs.id, { onDelete: "set null" }),
  /** Whether Autopilot writes its social post; null: as the rule of its app says. */
  autopilot: boolean("autopilot"),
  /** null: not tried yet. "written" stays when the post is deleted, so it is not written again by itself. */
  autopilotState: text("autopilot_state").$type<"writing" | "written" | "failed">(),
  /** Why the last try failed, in words for the member. */
  autopilotError: text("autopilot_error"),
  /** When the state was set. While writing, it names the try that holds the idea. */
  autopilotAt: at("autopilot_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** How Autopilot turns the ideas of one app into social posts. */
export const autopilotRules = pgTable(
  "autopilot_rules",
  {
    id: id(),
    /** null: ideas without an app. */
    appSlug: text("app_slug").references(() => apps.slug),
    enabled: boolean("enabled").notNull().default(false),
    /** true: every idea; false: only ideas it was switched on for. */
    allIdeas: boolean("all_ideas").notNull().default(true),
    accountIds: uuid("account_ids").array().notNull(),
    /** For ideas without a writing skill of their own. */
    skillId: uuid("skill_id").references(() => writingSkills.id, { onDelete: "set null" }),
    /** Who saved it last. It writes with their AI key and their permissions. */
    memberId: uuid("member_id").references(() => members.id, { onDelete: "set null" }),
    provider: text("provider").notNull(),
    /** How many days before the planned day it writes. */
    leadDays: integer("lead_days").notNull().default(2),
    /** Publish without approval. Counts only while `memberId` may schedule without approval. */
    direct: boolean("direct").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("autopilot_rules_app_key").on(t.appSlug).nullsNotDistinct(),
    check("autopilot_rules_lead_days", sql`${t.leadDays} between 1 and 14`),
  ],
);

// Docs of the team

/**
 * A doc and its place in the tree. The text is a TipTap document (docs/schema.ts) and changes only in numbered steps
 * (docs/steps.ts). Read it through `readableDocs` (docs/access.ts): some docs belong to one member alone.
 */
export const docs = pgTable(
  "docs",
  {
    id: id(),
    /** null: at the top. */
    parentId: uuid("parent_id").references((): AnyPgColumn => docs.id, { onDelete: "set null" }),
    /** Among the docs of the same parent, counted from 0. */
    position: integer("position").notNull().default(0),
    title: text("title").notNull().default(""),
    body: jsonb("body").notNull(),
    /** How many steps made the text. */
    version: integer("version").notNull().default(0),
    /** The version that was kept last in `doc_versions`. */
    keptVersion: integer("kept_version").notNull().default(0),
    /** The words of the text, for the search. Mentions leave no name in it. */
    plain: text("plain").notNull().default(""),
    /** The files its pictures come from. */
    mediaIds: uuid("media_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** The tables its text shows. */
    tableIds: uuid("table_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** The table it is a row of. That table is its parent too, so a row goes wherever its table goes. */
    tableId: uuid("table_id").references((): AnyPgColumn => docs.id, { onDelete: "cascade" }),
    /** What a row has in the columns of its table, by the number of the column (docs/table/columns.ts). */
    values: jsonb("values")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Only this member sees it. Docs inside have the same member. */
    privateTo: uuid("private_to").references(() => members.id, { onDelete: "cascade" }),
    /** Set when that member was removed from the Studio. */
    ownerLeftAt: at("owner_left_at"),
    lockedAt: at("locked_at"),
    lockedBy: uuid("locked_by").references(() => members.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    /** When the title or the text changed. */
    updatedAt: updatedAt(),
    deletedAt: at("deleted_at"),
    /** The doc that was deleted, for it and everything that was inside. */
    deletedWith: uuid("deleted_with"),
  },
  (t) => [
    index("docs_parent_idx").on(t.parentId, t.position),
    index("docs_deleted_idx").on(t.deletedWith),
    index("docs_media_idx").using("gin", t.mediaIds),
    index("docs_shows_idx").using("gin", t.tableIds),
    index("docs_table_idx").on(t.tableId, t.position),
  ],
);

/** What makes a doc a table: its columns and views. Its rows are docs with `table_id`. */
export const docTables = pgTable("doc_tables", {
  docId: uuid("doc_id")
    .primaryKey()
    .references(() => docs.id, { onDelete: "cascade" }),
  /** Made inside the text of another doc. It is deleted with the last text that shows it. */
  inText: boolean("in_text").notNull().default(false),
  /** Checked by docs/table/columns.ts and docs/table/views.ts. */
  columns: jsonb("columns").notNull(),
  views: jsonb("views").notNull(),
  /** Columns that were deleted or changed to another kind, for a day, so it can be undone. */
  removed: jsonb("removed")
    .notNull()
    .default(sql`'[]'::jsonb`),
  /** The column of dates whose rows stand in the Calendar. */
  calendarColumn: text("calendar_column"),
  /** Counts the changes of columns and views. */
  revision: integer("revision").notNull().default(1),
});

/** Pairs of rows in two tables. Both tables have a column for them with the same `link`. */
export const docRowLinks = pgTable(
  "doc_row_links",
  {
    link: text("link").notNull(),
    /** A row of the table the column was made in. */
    a: uuid("a")
      .notNull()
      .references(() => docs.id, { onDelete: "cascade" }),
    b: uuid("b")
      .notNull()
      .references(() => docs.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.link, t.a, t.b] }),
    index("doc_row_links_a_idx").on(t.a),
    index("doc_row_links_b_idx").on(t.b),
  ],
);

/** Docs a member keeps at the top of their own list. */
export const docPins = pgTable(
  "doc_pins",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    docId: uuid("doc_id")
      .notNull()
      .references(() => docs.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.docId] })],
);

/** Every change to a text in the order of the server. Kept for two days, for pages that were away. */
export const docSteps = pgTable(
  "doc_steps",
  {
    docId: uuid("doc_id")
      .notNull()
      .references(() => docs.id, { onDelete: "cascade" }),
    /** The version of the doc after this step. */
    version: integer("version").notNull(),
    step: jsonb("step").notNull(),
    /** The open page it came from, which leaves out its own steps when it reads. */
    client: text("client").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.docId, t.version] }), index("doc_steps_created_idx").on(t.createdAt)],
);

/** Open pages of a doc and where their cursor stands. A row that was not seen for a while counts as gone. */
export const docReaders = pgTable(
  "doc_readers",
  {
    docId: uuid("doc_id")
      .notNull()
      .references(() => docs.id, { onDelete: "cascade" }),
    client: text("client").notNull(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    /** Where the selection starts and ends, in the version named beside it. */
    anchor: integer("anchor"),
    head: integer("head"),
    version: integer("version").notNull().default(0),
    seenAt: at("seen_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.docId, t.client] })],
);

export const docVersions = pgTable(
  "doc_versions",
  {
    id: id(),
    docId: uuid("doc_id")
      .notNull()
      .references(() => docs.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: jsonb("body").notNull(),
    /** What a row had in the columns of its table. */
    values: jsonb("values").$type<Record<string, unknown>>(),
    /** Who changed the text last before it was kept. */
    memberId: uuid("member_id").references(() => members.id, { onDelete: "set null" }),
    /** "own": the text of one member that could not be joined with that of the team. */
    kind: text("kind").$type<"kept" | "own">().notNull().default("kept"),
    createdAt: createdAt(),
  },
  (t) => [index("doc_versions_doc_idx").on(t.docId, t.createdAt)],
);

export const docComments = pgTable(
  "doc_comments",
  {
    id: id(),
    docId: uuid("doc_id")
      .notNull()
      .references(() => docs.id, { onDelete: "cascade" }),
    /** The comment this one answers. */
    parentId: uuid("parent_id").references((): AnyPgColumn => docComments.id, { onDelete: "cascade" }),
    /** The block it is about; null: the whole doc. */
    blockId: text("block_id"),
    /** The words the block had. They stay when the block is gone. */
    quote: text("quote").notNull().default(""),
    text: text("text").notNull(),
    memberId: uuid("member_id").references(() => members.id, { onDelete: "set null" }),
    settledAt: at("settled_at"),
    settledBy: uuid("settled_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("doc_comments_doc_idx").on(t.docId, t.createdAt)],
);

/** Docs that members keep as templates. Those the Studio brings are in docs/templates.ts. */
export const docTemplates = pgTable("doc_templates", {
  id: id(),
  title: text("title").notNull(),
  body: jsonb("body").notNull(),
  createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// Analytics

export const metricWindow = pgEnum("metric_window", ["1h", "24h", "7d"]);

/** Metrics exactly as the network named them; never mapped to invented common values. */
export const metricSnapshots = pgTable(
  "metric_snapshots",
  {
    id: id(),
    deliveryId: uuid("delivery_id")
      .notNull()
      .references(() => socialDeliveries.id, { onDelete: "cascade" }),
    window: metricWindow("window").notNull(),
    metrics: jsonb("metrics").notNull(),
    takenAt: at("taken_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("metric_snapshots_delivery_window_key").on(t.deliveryId, t.window)],
);

export const followerSnapshots = pgTable(
  "follower_snapshots",
  {
    id: id(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => socialAccounts.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    followers: integer("followers").notNull(),
    takenAt: at("taken_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("follower_snapshots_account_day_key").on(t.accountId, t.day)],
);

// Activity log (append-only; see the migration that blocks UPDATE and DELETE)

const wordsOf = (t: Record<"targetLabel" | "actorName" | "actorEmail" | "ip", AnyPgColumn>) =>
  sql`(coalesce(${t.targetLabel}, '') || ' ' || coalesce(${t.actorName}, '') || ' ' || coalesce(${t.actorEmail}, '') || ' ' || coalesce(${t.ip}, ''))`;

export const activityLog = pgTable(
  "activity_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: at("at").notNull().defaultNow(),
    memberId: uuid("member_id"),
    /** Copied so entries stay readable after a member is removed. */
    actorEmail: text("actor_email"),
    actorName: text("actor_name"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    targetLabel: text("target_label"),
    appSlug: text("app_slug"),
    ip: text("ip"),
    details: jsonb("details")
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (t) => [
    index("activity_log_at_idx").on(t.at),
    index("activity_log_member_idx").on(t.memberId, t.at),
    index("activity_log_action_idx").on(t.action, t.at),
    index("activity_log_app_idx").on(t.appSlug, t.at),
    // The filter menus of a member who is limited to some apps, and an app together with a member or an action.
    index("activity_log_app_member_idx").on(t.appSlug, t.memberId, t.at),
    index("activity_log_app_action_idx").on(t.appSlug, t.action, t.at),
    index("activity_log_target_idx").on(t.targetId),
    index("activity_log_words_idx").using("gin", sql`(${wordsOf(t)}) gin_trgm_ops`),
  ],
);

/** What a search in the activity log looks through. Postgres uses the index only for this same expression. */
export const activityWords = wordsOf(activityLog);

// Notifications shown in the Studio

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    message: text("message").notNull(),
    link: text("link"),
    readAt: at("read_at"),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_member_idx").on(t.memberId, t.createdAt)],
);

// Workspace settings (time zone, default slots, ...)

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: uuid("updated_by").references(() => members.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
});

/**
 * Setup values an Owner enters in the Studio (GitHub App, each network's developer app), sealed with
 * the encryption key as one JSON blob per group so a database read shows nothing, not even a client id.
 * Environment values for the same group win over these (credentials/resolve.ts).
 */
export const connectionCredentials = pgTable("connection_credentials", {
  /** github_app, x, linkedin, meta, threads or google. */
  group: text("group").primaryKey(),
  valuesEnc: text("values_enc").notNull(),
  updatedBy: uuid("updated_by").references(() => members.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
});

/** One person's own key for one AI provider, sealed. Never returned to a browser. */
export const aiKeys = pgTable(
  "ai_keys",
  {
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    /** An id from ai/catalogue.ts. */
    provider: text("provider").notNull(),
    credentialEnc: text("credential_enc").notNull(),
    /** The model the person chose for this provider. Null until they choose one. */
    model: text("model"),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
    /** When the person last connected or picked this provider. The newest one is in use. */
    chosenAt: timestamp("chosen_at", { withTimezone: true }).notNull().defaultNow(),
    /** The team writes with it too, as long as its person may share one (ai/connection.ts). */
    shared: boolean("shared").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.provider] })],
);

/**
 * OpenAI keys as the version before `ai_keys` stored them. Nothing reads this table any more: it is kept so that
 * version still runs after a rollback, and a row goes when its person replaces or removes the key.
 */
export const aiConnections = pgTable("ai_connections", {
  memberId: uuid("member_id")
    .primaryKey()
    .references(() => members.id, { onDelete: "cascade" }),
  credentialEnc: text("credential_enc").notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * The assistant's chats. Each belongs to one member and nobody else reads it, Owners included. Removed three months
 * after the last message (assistant/store.ts).
 */
export const assistantChats = pgTable(
  "assistant_chats",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    /** One answer at a time: set while the assistant works, and past when that work died. */
    busyUntil: at("busy_until"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("assistant_chats_member_idx").on(t.memberId, t.updatedAt)],
);

/** What was said, in order. Nothing is changed or taken out afterwards: some models refuse a history that was edited. */
export const assistantMessages = pgTable(
  "assistant_messages",
  {
    id: id(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => assistantChats.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    /** A StoredMessage (assistant/types.ts). `json` and not `jsonb`: a provider wants its answer back as it sent it. */
    message: json("message").notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique("assistant_messages_seq_idx").on(t.chatId, t.seq)],
);

/** A change the assistant wants to make. It runs once, after the member said yes, from the input kept here. */
export const assistantChanges = pgTable(
  "assistant_changes",
  {
    id: id(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => assistantChats.id, { onDelete: "cascade" }),
    /** The answer that asked for it, and the place among its calls. */
    seq: integer("seq").notNull(),
    position: integer("position").notNull(),
    callId: text("call_id").notNull(),
    /** An operation of the catalogue. */
    operation: text("operation").notNull(),
    input: json("input").notNull(),
    /** What the card says: a ChangeAbout (assistant/types.ts). */
    about: json("about").notNull(),
    /** waiting, running, done, failed, discarded. */
    status: text("status").notNull().default("waiting"),
    /** What the model hears about it, and the card after a failure. */
    result: text("result"),
    message: text("message"),
    createdAt: createdAt(),
    decidedAt: at("decided_at"),
  },
  (t) => [unique("assistant_changes_place_idx").on(t.chatId, t.seq, t.position)],
);

// Connected tools: access tokens and apps that act for a member over MCP or the REST API

/** A token a member made for a script or a tool. The token itself is shown once and never stored. */
export const accessTokens = pgTable(
  "access_tokens",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    lastFour: text("last_four").notNull(),
    /** read, write, publish. */
    scopes: text("scopes").array().notNull(),
    /** null means every app the member may reach; otherwise the app slugs the token is limited to. */
    apps: text("apps").array(),
    expiresAt: at("expires_at").notNull(),
    lastUsedAt: at("last_used_at"),
    revokedAt: at("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("access_tokens_member_idx").on(t.memberId)],
);

/**
 * What a website reads the visible posts of one app with. Only a keyed hash is kept. A key acts for nobody: `createdBy`
 * is for the list, and the key goes on working when that member leaves.
 */
export const websiteKeys = pgTable(
  "website_keys",
  {
    id: id(),
    name: text("name").notNull(),
    appSlug: text("app_slug")
      .notNull()
      .references(() => apps.slug),
    keyHash: text("key_hash").notNull().unique(),
    lastFour: text("last_four").notNull(),
    /** Requests a minute. */
    perMinute: integer("per_minute").notNull(),
    /** null for a key that works until an Owner ends it. */
    expiresAt: at("expires_at"),
    lastUsedAt: at("last_used_at"),
    /** Ended by an Owner. Never cleared again. */
    endedAt: at("ended_at"),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("website_keys_app_idx").on(t.appSlug)],
);

/** How many requests of a key were answered and refused in the five minutes from `at`. The worker deletes old rows. */
export const websiteKeyCounts = pgTable(
  "website_key_counts",
  {
    keyId: uuid("key_id")
      .notNull()
      .references(() => websiteKeys.id, { onDelete: "cascade" }),
    at: at("at").notNull(),
    answered: integer("answered").notNull().default(0),
    refused: integer("refused").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.keyId, t.at] }), index("website_key_counts_at_idx").on(t.at)],
);

/** Apps that introduced themselves to the Studio's sign-in for tools. The name is the app's own claim. */
export const oauthClients = pgTable("oauth_clients", {
  /** The address of the client's metadata document, or an ID the Studio gave out at registration. */
  clientId: text("client_id").primaryKey(),
  /** metadata or registered. */
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  /** The app's own website, when it named one. */
  website: text("website"),
  redirectUris: text("redirect_uris").array().notNull(),
  /** For a metadata document: when it has to be read again. */
  refreshAfter: at("refresh_after"),
  createdAt: createdAt(),
});

/**
 * One member's connection for tools: what it may do, and the code in the address a tool connects to. The code is no
 * secret: it gives access only after its own member has signed in, so it can be shown again and handed out.
 */
export const toolConnections = pgTable(
  "tool_connections",
  {
    id: id(),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    /** read, write, publish. */
    scopes: text("scopes").array().notNull(),
    /** null means every app the member may reach; otherwise the app slugs the connection is limited to. */
    apps: text("apps").array(),
    /** null: until someone ends it. */
    expiresAt: at("expires_at"),
    pausedAt: at("paused_at"),
    endedAt: at("ended_at"),
    /** The member themselves, or whoever manages connections and made it for them. */
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
    /** Who changed or paused it last. A member cannot undo what somebody else decided. */
    changedBy: uuid("changed_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("tool_connections_member_idx").on(t.memberId)],
);

/** One connected app of one member: what they allowed it to do. */
export const oauthGrants = pgTable(
  "oauth_grants",
  {
    id: id(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => members.id, { onDelete: "cascade" }),
    /** The connection whose address the app used; null for the address without a code. Its limits apply to every call. */
    connectionId: uuid("connection_id").references(() => toolConnections.id, { onDelete: "cascade" }),
    /** Copied when it was allowed, so the list and the log keep the name the member saw. */
    clientName: text("client_name").notNull(),
    scopes: text("scopes").array().notNull(),
    lastUsedAt: at("last_used_at"),
    endedAt: at("ended_at"),
    /** member, owner, code_reused, renewal_reused or unused. */
    endedReason: text("ended_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("oauth_grants_member_idx").on(t.memberId),
    index("oauth_grants_connection_idx").on(t.connectionId),
  ],
);

/** A code from the consent page, good once and for a minute. */
export const oauthCodes = pgTable("oauth_codes", {
  codeHash: text("code_hash").primaryKey(),
  clientId: text("client_id")
    .notNull()
    .references(() => oauthClients.clientId, { onDelete: "cascade" }),
  memberId: uuid("member_id")
    .notNull()
    .references(() => members.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  scopes: text("scopes").array().notNull(),
  resource: text("resource").notNull(),
  expiresAt: at("expires_at").notNull(),
  usedAt: at("used_at"),
  /** The access given for this code, so a second use can end it. */
  grantId: uuid("grant_id").references(() => oauthGrants.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
});

/** Access (one hour) and renewal tokens of a connected app, as keyed hashes. */
export const oauthTokens = pgTable(
  "oauth_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => oauthGrants.id, { onDelete: "cascade" }),
    /** access or renewal. */
    kind: text("kind").notNull(),
    expiresAt: at("expires_at").notNull(),
    /** A renewal token that was exchanged. Presenting it again ends the whole connection. */
    usedAt: at("used_at"),
    createdAt: createdAt(),
  },
  (t) => [index("oauth_tokens_grant_idx").on(t.grantId)],
);

/** Repeat keys: the first answer of a call that changed something, kept for a day so a retry does not act twice. */
export const toolCalls = pgTable(
  "tool_calls",
  {
    /** The access token or connected app that made the call. */
    credentialId: uuid("credential_id").notNull(),
    key: text("key").notNull(),
    operation: text("operation").notNull(),
    inputHash: text("input_hash").notNull(),
    /** null while the call is still running. Holds IDs and states, never a text. */
    answer: jsonb("answer"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.credentialId, t.key] }), index("tool_calls_created_idx").on(t.createdAt)],
);

export const backupState = pgEnum("backup_state", ["running", "success", "warning", "failed"]);

/** S3 compatible buckets that backups are sent to (Settings > Backup > S3 storage). The key pair is sealed as one value. */
export const backupStorages = pgTable("backup_storages", {
  id: id(),
  name: text("name").notNull().unique(),
  description: text("description").notNull().default(""),
  protocol: text("protocol").notNull().default("https"),
  host: text("host").notNull(),
  port: integer("port"),
  /** Folder inside the bucket, without a slash at either end. */
  path: text("path").notNull().default(""),
  bucket: text("bucket").notNull(),
  region: text("region").notNull(),
  keysEnc: text("keys_enc").notNull(),
  /** False after a validation or an upload was refused. Every storage is validated again each hour. */
  usable: boolean("usable").notNull().default(true),
  lastError: text("last_error"),
  validatedAt: at("validated_at").notNull().defaultNow(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Every run of a backup. At most one is `running`; the index below makes that a rule of the database. */
export const backupExecutions = pgTable(
  "backup_executions",
  {
    id: id(),
    /** schedule, manual, import (the state before an import) or found (a file that was in the backup folder without an entry). */
    trigger: text("trigger").notNull(),
    startedBy: uuid("started_by").references(() => members.id, { onDelete: "set null" }),
    startedByName: text("started_by_name"),
    state: backupState("state").notNull().default("running"),
    /** `studio-<stamp>`, the start of the file names. Null until the database is written. */
    name: text("name").unique(),
    /** The dump and every file it needs. Files are stored once, so backups share them. */
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull().default(0),
    /** Whether this server still has it. */
    local: boolean("local").notNull().default(false),
    output: text("output").notNull().default(""),
    startedAt: at("started_at").notNull().defaultNow(),
    /** When a worker took it, and its last sign of life. A run whose worker stopped is marked as failed. */
    claimedAt: at("claimed_at"),
    heartbeatAt: at("heartbeat_at"),
    endedAt: at("ended_at"),
  },
  (t) => [
    index("backup_executions_started_idx").on(t.startedAt),
    uniqueIndex("backup_executions_one_running")
      .on(t.state)
      .where(sql`${t.state} = 'running'`),
  ],
);

/** The result of sending one backup to one storage. */
export const backupCopies = pgTable(
  "backup_copies",
  {
    id: id(),
    executionId: uuid("execution_id")
      .notNull()
      .references(() => backupExecutions.id, { onDelete: "cascade" }),
    /** Null after the storage was removed: the files are still there, but the Studio has no key for them any more. */
    storageId: uuid("storage_id").references(() => backupStorages.id, { onDelete: "set null" }),
    storageName: text("storage_name").notNull(),
    ok: boolean("ok").notNull(),
    reason: text("reason"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("backup_copies_execution_storage_key").on(t.executionId, t.storageId),
    index("backup_copies_storage_idx").on(t.storageId),
  ],
);

// Work: projects and tasks

/** Work for a client or for the team itself. Never deleted, only put away. */
export const projects = pgTable("projects", {
  id: id(),
  name: text("name").notNull(),
  /** null: for the whole team. */
  appSlug: text("app_slug").references(() => apps.slug),
  /** Counts the changes of its name, app and states. */
  revision: integer("revision").notNull().default(1),
  archivedAt: at("archived_at"),
  createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** The states of a project in their order. The last one is always the one for what is done. */
export const projectStates = pgTable(
  "project_states",
  {
    id: id(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    done: boolean("done").notNull().default(false),
  },
  (t) => [
    index("project_states_project_idx").on(t.projectId, t.position),
    uniqueIndex("project_states_done_idx")
      .on(t.projectId)
      .where(sql`${t.done}`),
  ],
);

/**
 * Every task of the Studio, whatever it belongs to. `doneAt` says that it is done for each kind, so lists of tasks need
 * to know nothing about states.
 */
export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    stateId: uuid("state_id").references(() => projectStates.id),
    name: text("name").notNull(),
    note: text("note").notNull().default(""),
    personId: uuid("person_id").references(() => members.id, { onDelete: "set null" }),
    startsOn: date("starts_on", { mode: "string" }),
    dueOn: date("due_on", { mode: "string" }),
    /** null: neither more nor less than others. */
    priority: text("priority").$type<"urgent" | "high" | "low">(),
    plannedMinutes: integer("planned_minutes"),
    /** Another task of the same project. */
    waitsFor: uuid("waits_for").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    /** Comes again after so many of `repeatUnit`; both or neither. */
    repeatEvery: integer("repeat_every"),
    repeatUnit: text("repeat_unit").$type<"day" | "week" | "month">(),
    /** The day of the month it is meant for, so what fell on 28 February is due on 31 March again. */
    repeatDay: integer("repeat_day"),
    /** The task it came again from. */
    madeFrom: uuid("made_from").references((): AnyPgColumn => tasks.id, { onDelete: "set null" }),
    mediaIds: uuid("media_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** Counts the changes of its fields and parts. */
    revision: integer("revision").notNull().default(1),
    doneAt: at("done_at"),
    doneBy: uuid("done_by").references(() => members.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: at("deleted_at"),
  },
  (t) => [
    index("tasks_project_idx").on(t.projectId),
    index("tasks_state_idx").on(t.stateId),
    index("tasks_person_idx")
      .on(t.personId)
      .where(sql`${t.doneAt} is null and ${t.deletedAt} is null`),
    index("tasks_waits_idx").on(t.waitsFor),
    index("tasks_due_idx").on(t.dueOn),
    index("tasks_media_idx").using("gin", t.mediaIds),
    uniqueIndex("tasks_made_from_idx")
      .on(t.madeFrom)
      .where(sql`${t.deletedAt} is null`),
  ],
);

export const taskParts = pgTable(
  "task_parts",
  {
    id: id(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    done: boolean("done").notNull().default(false),
  },
  (t) => [index("task_parts_task_idx").on(t.taskId, t.position)],
);

export const taskComments = pgTable(
  "task_comments",
  {
    id: id(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    memberId: uuid("member_id").references(() => members.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("task_comments_task_idx").on(t.taskId, t.createdAt)],
);

/** Who changed what: the name of a state, the number of a member, or a day, as `kind` says. */
export const taskEvents = pgTable(
  "task_events",
  {
    id: id(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    memberId: uuid("member_id").references(() => members.id, { onDelete: "set null" }),
    kind: text("kind").$type<"made" | "state" | "person" | "due" | "restored">().notNull(),
    before: text("before"),
    after: text("after"),
    /** The connected tool it came through, or the assistant. */
    via: text("via"),
    createdAt: createdAt(),
  },
  (t) => [index("task_events_task_idx").on(t.taskId, t.createdAt)],
);
