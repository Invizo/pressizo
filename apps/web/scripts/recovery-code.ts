import { proxyTrust } from "@studio/core/auth/http";
import { issueRecoveryCode } from "@studio/core/auth/recovery";
import { loadConfig } from "@studio/core/config";
import { createDb } from "@studio/core/db/client";

/**
 * pnpm studio:recovery-code
 * Prints a one-time sign-in code for the Owner. It reads the database from the server's own
 * environment and has no web address, so only someone with a shell on the server can run it.
 */
async function main(): Promise<void> {
  const cfg = loadConfig();
  const { db, sql } = createDb(cfg.DATABASE_URL, 2);
  try {
    const { email, code, expiresAt } = await issueRecoveryCode({
      db,
      secret: cfg.AUTH_SECRET,
      appUrl: cfg.APP_URL,
      trustProxy: proxyTrust(cfg),
      mailer: { send: async () => undefined },
    });
    console.log(`Sign-in code for ${email}: ${code}`);
    console.log(`It works once and expires at ${expiresAt.toISOString()} (10 minutes).`);
    console.log(`Enter it on ${new URL("/sign-in", cfg.APP_URL).toString()} with that email address.`);
    console.log("This was recorded in the activity log. Any earlier unused code no longer works.");
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
