import { eq } from "drizzle-orm";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { emailOTP } from "better-auth/plugins";
import { accounts, members, sessions, verifications } from "../db/schema";
import { logger } from "../logging/logger";
import { clock, type AuthDeps } from "./deps";
import { generateCode, hashSessionToken, hmac, randomToken } from "./hash";
import {
  ABSOLUTE_SESSION_MS,
  CODE_LENGTH,
  CODE_TTL_MS,
  MAX_WRONG_ENTRIES_PER_CODE,
  PASSWORD_MAX,
  PASSWORD_MIN,
} from "./policy";

/**
 * Better Auth on the Studio's own tables: `members` are its users, and it owns passwords, emailed codes and the
 * making of sessions. Who may do what stays with rbac/authorize.ts, which reads the same rows.
 *
 * Its HTTP handler is not mounted. Its endpoints know nothing of the CSRF token, the lockout, the activity log or a
 * read-only role preview, so the Studio's routes call `auth.api` after their own checks.
 */

/** Set by us from clientIp(), so Better Auth never reads a forwarded header the Studio does not trust. */
const IP_HEADER = "x-studio-client-ip";

/** Codes thrown when an account may not have a session. */
export const MEMBER_WAITING = "MEMBER_WAITING";
export const MEMBER_NO_ACCESS = "MEMBER_NO_ACCESS";

type AdapterFactory = ReturnType<typeof drizzleAdapter>;
type Adapter = ReturnType<AdapterFactory>;
type Where = NonNullable<Parameters<Adapter["findMany"]>[0]["where"]>;

/**
 * Better Auth stores session tokens as they are. The Studio stores only a keyed hash, so a copy of the database signs
 * nobody in: tokens are hashed on the way in, also inside a transaction, and a new session is handed back with the
 * token its cookie needs.
 */
function withHashedTokens(inner: Adapter, secret: string): Adapter {
  const hash = (value: unknown) => (typeof value === "string" ? hashSessionToken(secret, value) : value);
  const hashWhere = <T extends Where | undefined>(model: string, where: T): T =>
    (model === "session"
      ? where?.map((w) =>
          w.field === "token"
            ? { ...w, value: Array.isArray(w.value) ? w.value.map(hash) : hash(w.value) }
            : w,
        )
      : where) as T;
  const hashData = <T>(model: string, data: T): T =>
    model === "session" && data && typeof data === "object" && "token" in data
      ? { ...data, token: hash(data.token) }
      : data;
  return {
    ...inner,
    create: async (input) => {
      const row = await inner.create({ ...input, data: hashData(input.model, input.data) });
      return input.model === "session" ? { ...row, token: (input.data as { token?: unknown }).token } : row;
    },
    findOne: (input) => inner.findOne({ ...input, where: hashWhere(input.model, input.where) }),
    findMany: (input) => inner.findMany({ ...input, where: hashWhere(input.model, input.where) }),
    count: (input) => inner.count({ ...input, where: hashWhere(input.model, input.where) }),
    update: (input) =>
      inner.update({
        ...input,
        where: hashWhere(input.model, input.where),
        update: hashData(input.model, input.update),
      }),
    updateMany: (input) =>
      inner.updateMany({
        ...input,
        where: hashWhere(input.model, input.where),
        update: hashData(input.model, input.update),
      }),
    delete: (input) => inner.delete({ ...input, where: hashWhere(input.model, input.where) }),
    deleteMany: (input) => inner.deleteMany({ ...input, where: hashWhere(input.model, input.where) }),
    transaction: (run) => inner.transaction((tx) => run(withHashedTokens(tx as Adapter, secret))),
  } as Adapter;
}

function build(deps: AuthDeps) {
  const store = drizzleAdapter(deps.db, {
    provider: "pg",
    schema: { members, sessions, accounts, verifications },
    transaction: true,
  });
  return betterAuth({
    appName: "Pressizo",
    baseURL: deps.appUrl,
    secret: deps.secret,
    database: (options: Parameters<AdapterFactory>[0]) => withHashedTokens(store(options), deps.secret),
    telemetry: { enabled: false },
    // Its messages can hold addresses, so only that something failed is logged.
    logger: {
      level: "error",
      log: (_level, message) => logger().error({ event: "auth.library" }, message),
    },
    // Requests are counted by the Studio's own limits (signin.ts, rate-limit/limiter.ts).
    rateLimit: { enabled: false },
    advanced: {
      database: { generateId: false },
      ipAddress: { ipAddressHeaders: [IP_HEADER] },
    },
    user: {
      modelName: "members",
      additionalFields: {
        status: { type: "string", required: false, input: false, defaultValue: "pending" },
      },
    },
    session: {
      modelName: "sessions",
      fields: { userId: "memberId", token: "tokenHash", ipAddress: "ip" },
      expiresIn: ABSOLUTE_SESSION_MS / 1000,
      // The idle limit and the 30 days are applied by lookupSession().
      disableSessionRefresh: true,
      additionalFields: {
        csrfSecret: {
          type: "string",
          required: true,
          input: false,
          returned: false,
          defaultValue: () => randomToken(),
        },
        lastUsedAt: { type: "date", required: false, input: false },
      },
    },
    account: { modelName: "accounts", fields: { userId: "memberId" } },
    verification: { modelName: "verifications" },
    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
      requireEmailVerification: true,
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
    },
    plugins: [
      emailOTP({
        otpLength: CODE_LENGTH,
        expiresIn: CODE_TTL_MS / 1000,
        allowedAttempts: MAX_WRONG_ENTRIES_PER_CODE,
        disableSignUp: true,
        generateOTP: () => generateCode(),
        storeOTP: { hash: async (code) => hmac(deps.secret, "emailed-code", code) },
        // codes.ts takes the code from createVerificationOTP and decides itself who is mailed.
        sendVerificationOTP: async () => {
          throw new Error("Codes are mailed by the Studio, not by Better Auth.");
        },
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          // Nobody gets in by registering: a role is given by a person or by an invite.
          before: async (user) => ({
            data: { ...user, status: "pending", createdAt: clock(deps), updatedAt: clock(deps) },
          }),
        },
      },
      session: {
        create: {
          before: async (session) => {
            const [member] = await deps.db
              .select({ status: members.status })
              .from(members)
              .where(eq(members.id, session.userId));
            if (member?.status !== "active") {
              throw new APIError("FORBIDDEN", {
                code: member?.status === "pending" ? MEMBER_WAITING : MEMBER_NO_ACCESS,
              });
            }
            const now = clock(deps);
            return {
              data: {
                ...session,
                ipAddress: session.ipAddress || null,
                userAgent: session.userAgent?.slice(0, 300) || null,
                createdAt: now,
                updatedAt: now,
                lastUsedAt: now,
                expiresAt: new Date(now.getTime() + ABSOLUTE_SESSION_MS),
              },
            };
          },
        },
      },
    },
  });
}

export type StudioAuth = ReturnType<typeof build>;

const built = new WeakMap<AuthDeps["db"], { deps: AuthDeps; auth: StudioAuth }>();

/** The Better Auth instance for these dependencies, made once per database handle. */
export function authFor(deps: AuthDeps): StudioAuth {
  const hit = built.get(deps.db);
  if (
    hit &&
    hit.deps.secret === deps.secret &&
    hit.deps.appUrl === deps.appUrl &&
    hit.deps.now === deps.now
  ) {
    return hit.auth;
  }
  const auth = build(deps);
  built.set(deps.db, { deps, auth });
  return auth;
}

/** The request facts a new session keeps, in the form `auth.api` reads them. */
export function clientHeaders(input: { ip?: string | null; userAgent?: string | null }): Headers {
  const headers = new Headers();
  if (input.ip) headers.set(IP_HEADER, input.ip);
  if (input.userAgent) headers.set("user-agent", input.userAgent);
  return headers;
}

/** The stable code of a refusal by Better Auth, or null when something else went wrong. */
export function authErrorCode(error: unknown): string | null {
  if (!(error instanceof APIError)) return null;
  const code = (error.body as { code?: unknown } | undefined)?.code;
  return typeof code === "string" ? code : null;
}
