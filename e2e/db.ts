import { createRequire } from "node:module";

const DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgres://studio:studio@localhost:5432/studio";

type Sql = ReturnType<typeof import("postgres").default>;

/** Runs a callback with a short-lived connection to the test database (never a real one). */
export async function withDb<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
  const require = createRequire(new URL("../packages/core/package.json", import.meta.url));
  const loaded = require("postgres") as {
    default?: typeof import("postgres").default;
  } & typeof import("postgres").default;
  const postgres = loaded.default ?? loaded;
  const sql = postgres(DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    return await fn(sql);
  } finally {
    await sql.end({ timeout: 2 });
  }
}

/** The X-CSRF-Tokens an owner's pages could send: one per live session in the test database, newest first. */
export async function csrfTokensOf(email: string): Promise<string[]> {
  const { createHmac } = await import("node:crypto");
  const rows = await withDb(
    (sql) =>
      sql`select s.csrf_secret from sessions s join members m on m.id = s.member_id
          where m.email = ${email} and s.revoked_at is null order by s.created_at desc`,
  );
  return rows.map((r) =>
    createHmac("sha256", r.csrf_secret as string)
      .update("studio-csrf-token")
      .digest("base64url"),
  );
}

/**
 * The web app reads stored setup values through a short cache: 300 ms next to the mock servers, 5 seconds otherwise
 * (apps/web/src/lib/credentials.ts). A spec that changes those rows directly in the database waits it out before it
 * looks at a page, as another instance would.
 */
export const settleCredentialCache = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 600));
