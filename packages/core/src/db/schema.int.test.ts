import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTempDatabase, type TempDatabase } from "../testing/database";

const expectedTables = [
  "access_tokens",
  "accounts",
  "activity_log",
  "ai_connections",
  "ai_keys",
  "app_terms",
  "apps",
  "assistant_changes",
  "assistant_chats",
  "assistant_messages",
  "autopilot_rules",
  "backup_copies",
  "backup_executions",
  "backup_storages",
  "connection_credentials",
  "doc_comments",
  "doc_pins",
  "doc_readers",
  "doc_row_links",
  "doc_steps",
  "doc_tables",
  "doc_templates",
  "doc_versions",
  "docs",
  "email_changes",
  "follower_snapshots",
  "github_installations",
  "ideas",
  "invites",
  "media",
  "members",
  "metric_snapshots",
  "notifications",
  "oauth_clients",
  "oauth_codes",
  "oauth_grants",
  "oauth_states",
  "oauth_tokens",
  "pending_connections",
  "post_revisions",
  "post_share_answers",
  "post_shares",
  "post_sites",
  "post_versions",
  "posts",
  "project_states",
  "projects",
  "rate_limit_counters",
  "repo_connection",
  "roles",
  "sessions",
  "settings",
  "short_link_clicks",
  "short_links",
  "sign_in_attempts",
  "sign_in_codes",
  "sign_in_lockouts",
  "social_account_apps",
  "social_accounts",
  "social_deliveries",
  "social_posts",
  "task_comments",
  "task_events",
  "task_parts",
  "tasks",
  "tool_calls",
  "tool_connections",
  "verifications",
  "website_key_counts",
  "website_keys",
  "writing_skills",
];

describe("migrations", () => {
  let db: TempDatabase;
  beforeAll(async () => {
    db = await createTempDatabase({ migrated: true });
  });
  afterAll(async () => {
    await db?.drop();
  });

  it("create every table in an empty database", async () => {
    const rows = await db.sql<{ table_name: string }[]>`
      select table_name from information_schema.tables
      where table_schema = 'public' order by table_name`;
    expect(rows.map((r) => r.table_name)).toEqual(expectedTables);
  });

  it("allow only one connected repository", async () => {
    await expect(
      db.sql`insert into repo_connection (id, installation_id, owner, repo, branch) values (2, '1', 'o', 'r', 'main')`,
    ).rejects.toThrow(/repo_connection_single_row/);
  });

  it("keep member addresses unique regardless of case", async () => {
    const [role] = await db.sql<{ id: string }[]>`insert into roles (name) values ('Test role') returning id`;
    await db.sql`insert into members (email, role_id) values ('a@example.com', ${role!.id})`;
    await expect(
      db.sql`insert into members (email, role_id) values ('A@example.com', ${role!.id})`,
    ).rejects.toThrow();
  });
});
