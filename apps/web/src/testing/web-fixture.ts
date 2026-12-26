import { createSession } from "@studio/core/auth/sessions";
import { buildSessionCookie } from "@studio/core/auth/cookie";
import { csrfTokenFor } from "@studio/core/auth/csrf";
import { resetConfigForTests } from "@studio/core/config";
import { createAuthFixture, TEST_SECRET, type AuthFixture } from "@studio/core/testing/auth-fixture";
import { testStorageConfig } from "@studio/core/testing/env";

export const WEB_APP_URL = "http://localhost:3000";

export type SignedIn = { memberId: string; cookie: string; csrf: string };
export type WebFixture = {
  auth: AuthFixture;
  /** Signs a member with this built-in role in. The Owner is the fixture's own. */
  signIn: (
    role: "owner" | "admin" | "editor" | "writer" | "viewer",
    appScope?: string[],
  ) => Promise<SignedIn>;
  /** The member previews another role from now on, as the Roles page does it. */
  preview: (who: SignedIn, role: string) => Promise<void>;
  /** A request as the browser sends it. */
  request: (path: string, who?: SignedIn | null, init?: RequestInit) => Request;
  close: () => Promise<void>;
};

/**
 * Runs route handlers in this process against a throwaway database. The handlers read the process configuration, so
 * this fills it in before they are called: import them after the fixture, or call them only from inside a test.
 */
export async function createWebFixture(env: Record<string, string> = {}): Promise<WebFixture> {
  const auth = await createAuthFixture({ appUrl: WEB_APP_URL, now: undefined });
  const storage = testStorageConfig();
  Object.assign(process.env, {
    APP_URL: WEB_APP_URL,
    DATABASE_URL: auth.temp.url,
    AUTH_SECRET: TEST_SECRET,
    WORKSPACE_TIME_ZONE: "Europe/Berlin",
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    OWNER_EMAIL: "owner@example.com",
    SMTP_HOST: "127.0.0.1",
    MAIL_FROM: "Studio <studio@example.com>",
    S3_ENDPOINT: storage.endpoint,
    S3_BUCKET: storage.bucket,
    S3_ACCESS_KEY_ID: storage.accessKeyId,
    S3_SECRET_ACCESS_KEY: storage.secretAccessKey,
    MOCK_PROVIDERS: "1",
    LOG_LEVEL: "fatal",
    ...env,
  });
  resetConfigForTests();

  async function memberWith(role: string, appScope?: string[]): Promise<string> {
    if (role === "owner") return auth.ownerId;
    const id = await auth.addMember(`${role}-${Math.random().toString(36).slice(2, 8)}@example.com`);
    await auth.temp.sql`update members set name = ${`Test ${role}`}, app_scope = ${appScope ?? null},
      role_id = (select id from roles where built_in_key = ${role}) where id = ${id}`;
    return id;
  }

  return {
    auth,
    async signIn(role, appScope) {
      const memberId = await memberWith(role, appScope);
      const { token, session } = await createSession(auth.deps, { memberId });
      const cookie = buildSessionCookie(token, { appUrl: WEB_APP_URL }).split(";")[0]!;
      return { memberId, cookie, csrf: csrfTokenFor(session.csrfSecret) };
    },
    async preview(who, role) {
      await auth.temp.sql`update sessions set
        preview_role_id = (select id from roles where built_in_key = ${role}) where member_id = ${who.memberId}`;
    },
    request(path, who, init = {}) {
      const headers = new Headers(init.headers);
      if (who) headers.set("cookie", who.cookie);
      if (init.method && init.method !== "GET") {
        headers.set("origin", WEB_APP_URL);
        if (who) headers.set("x-csrf-token", who.csrf);
      }
      return new Request(new URL(path, WEB_APP_URL), { ...init, headers });
    },
    close: () => auth.close(),
  };
}
