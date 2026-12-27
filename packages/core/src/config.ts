import { z } from "zod";

export class ConfigError extends Error {
  readonly variables: string[];

  constructor(issues: { variable: string; problem: string }[]) {
    super(
      "Invalid environment configuration:\n" +
        issues.map((issue) => `  ${issue.variable}: ${issue.problem}`).join("\n"),
    );
    this.name = "ConfigError";
    this.variables = [...new Set(issues.map((issue) => issue.variable))];
  }
}

const optionalText = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value.trim() === "" ? undefined : value));

const optionalUrl = optionalText.pipe(z.url().optional());

const bool = (fallback: boolean) =>
  optionalText.transform((value) => (value === undefined ? fallback : ["1", "true", "yes"].includes(value)));

const key32 = z.string().transform((value, ctx) => {
  const bytes = Buffer.from(value, "base64");
  if (bytes.length !== 32) {
    ctx.addIssue({ code: "custom", message: "must be 32 bytes encoded as base64" });
    return z.NEVER;
  }
  return bytes;
});

/** An IANA name. A bare offset such as +05:00 is none: Postgres reads its sign the other way round. */
export function isTimeZone(value: string): boolean {
  if (!/^[A-Za-z]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Addresses of outside services. Each one defaults to the real service. */
export const PROVIDER_URLS = [
  "GITHUB_API_URL",
  "GITHUB_WEB_URL",
  "GITHUB_TOKEN_URL",
  "X_API_URL",
  "X_AUTH_URL",
  "LINKEDIN_API_URL",
  "LINKEDIN_AUTH_URL",
  "BLUESKY_SERVICE_URL",
  "META_GRAPH_URL",
  "META_AUTH_URL",
  "THREADS_API_URL",
  "THREADS_AUTH_URL",
  "YOUTUBE_API_URL",
  "YOUTUBE_UPLOAD_URL",
  "GOOGLE_AUTH_URL",
  "GOOGLE_TOKEN_URL",
  "CLOUDFLARE_API_URL",
  "OPENAI_API_URL",
  "ANTHROPIC_API_URL",
  "DEEPSEEK_API_URL",
  "ZAI_API_URL",
  "COMMANDCODE_API_URL",
  "OPENROUTER_API_URL",
] as const;

/** True for this machine and for names only a local network knows, such as the Compose service `mocks`. */
function isLocalAddress(url: string): boolean {
  const host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  // A name without a dot is localhost, a Compose service or an IPv6 literal. No real provider is reached that way.
  if (!host.includes(".")) return true;
  return /\.(localhost|internal|local)$/.test(host) || /^(127|0)(\.\d+){3}$/.test(host);
}

export const configSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.url(),
  /** Public https address GitHub sends webhooks to when APP_URL is local, for example a tunnel. */
  WEBHOOK_BASE_URL: optionalUrl,
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must be a postgres:// URL"),
  OWNER_EMAIL: optionalText.pipe(z.email("must be an email address").optional()),
  OWNER_NAME: optionalText,
  ENCRYPTION_KEY: key32,
  ENCRYPTION_KEY_VERSION: z.coerce.number().int().positive().default(1),
  ENCRYPTION_KEY_PREVIOUS: optionalText.pipe(key32.optional()),
  AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
  /** What the Studio starts with. An Owner chooses the zone in Settings: workspace/time-zone.ts. */
  WORKSPACE_TIME_ZONE: optionalText.refine(
    (zone) => zone === undefined || isTimeZone(zone),
    "must be empty or an IANA time zone, for example Europe/Berlin",
  ),
  /** Where people who use this Studio find its source code, which the AGPL asks for. A changed version names its own. */
  SOURCE_CODE_URL: optionalUrl.transform((url) => url ?? "https://github.com/Invizo/pressizo"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  TRUST_PROXY: bool(false),
  /** Counts only together with TRUST_PROXY: auth/http.ts. */
  CLIENT_IP_HEADER: optionalText.refine(
    (name) => name === undefined || /^[a-z0-9-]{1,64}$/i.test(name),
    "must be empty or the name of a header, for example cf-connecting-ip",
  ),

  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: bool(false),
  SMTP_USER: optionalText,
  SMTP_PASSWORD: optionalText,
  MAIL_FROM: z.string().min(3),

  S3_ENDPOINT: z.url(),
  S3_PUBLIC_ENDPOINT: optionalUrl,
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: bool(true),

  GITHUB_APP_ID: optionalText,
  GITHUB_APP_SLUG: optionalText,
  GITHUB_APP_PRIVATE_KEY: optionalText,
  GITHUB_WEBHOOK_SECRET: optionalText,
  GITHUB_APP_CLIENT_ID: optionalText,
  GITHUB_APP_CLIENT_SECRET: optionalText,
  GITHUB_API_URL: z.url().default("https://api.github.com"),
  GITHUB_WEB_URL: z.url().default("https://github.com"),
  /** Only when the server reaches GitHub's token address differently than the browser (the local stack). */
  GITHUB_TOKEN_URL: optionalUrl,

  X_CLIENT_ID: optionalText,
  X_CLIENT_SECRET: optionalText,
  X_API_URL: z.url().default("https://api.x.com"),
  X_AUTH_URL: z.url().default("https://x.com"),

  LINKEDIN_CLIENT_ID: optionalText,
  LINKEDIN_CLIENT_SECRET: optionalText,
  LINKEDIN_API_URL: z.url().default("https://api.linkedin.com"),
  LINKEDIN_AUTH_URL: z.url().default("https://www.linkedin.com"),
  /** What the LinkedIn developer app can do: "profile" (sign-in and sharing) or "pages" (Community Management API). */
  LINKEDIN_ACCESS: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.enum(["profile", "pages"]).default("profile"),
  ),
  LINKEDIN_VERSION: z
    .string()
    .regex(/^\d{6}$/, "must be YYYYMM")
    .default("202611"),

  /**
   * Networks, split by commas, where the Studio may also ask for the permission to comment, needed for a first comment:
   * facebook, instagram, threads, youtube. The developer app must have that permission first, or connecting fails.
   */
  FIRST_COMMENT_NETWORKS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((n) => n.trim().toLowerCase())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(["facebook", "instagram", "threads", "youtube"]))),

  BLUESKY_SERVICE_URL: z.url().default("https://bsky.social"),
  BLUESKY_ENABLED: bool(true),

  META_APP_ID: optionalText,
  META_APP_SECRET: optionalText,
  META_GRAPH_URL: z.url().default("https://graph.facebook.com"),
  META_AUTH_URL: z.url().default("https://www.facebook.com"),
  META_GRAPH_VERSION: z
    .string()
    .regex(/^v\d+\.\d+$/, "must look like v27.0")
    .default("v27.0"),

  THREADS_APP_ID: optionalText,
  THREADS_APP_SECRET: optionalText,
  THREADS_API_URL: z.url().default("https://graph.threads.com"),
  THREADS_AUTH_URL: z.url().default("https://threads.com"),

  GOOGLE_CLIENT_ID: optionalText,
  GOOGLE_CLIENT_SECRET: optionalText,
  YOUTUBE_API_URL: z.url().default("https://www.googleapis.com"),
  YOUTUBE_UPLOAD_URL: z.url().default("https://www.googleapis.com"),
  GOOGLE_AUTH_URL: z.url().default("https://accounts.google.com"),
  GOOGLE_TOKEN_URL: z.url().default("https://oauth2.googleapis.com"),

  CLOUDFLARE_API_TOKEN: optionalText,
  CLOUDFLARE_ACCOUNT_ID: optionalText,
  CLOUDFLARE_WEB_ANALYTICS_SITE_TAG: optionalText,
  CLOUDFLARE_API_URL: z.url().default("https://api.cloudflare.com"),
  /** Optional: replaces the address of the site in its setup (site/store.ts). */
  BLOG_BASE_URL: optionalUrl,

  OPENAI_API_URL: z.url().default("https://api.openai.com/v1"),
  ANTHROPIC_API_URL: z.url().default("https://api.anthropic.com/v1"),
  DEEPSEEK_API_URL: z.url().default("https://api.deepseek.com"),
  ZAI_API_URL: z.url().default("https://api.z.ai/api/paas/v4"),
  COMMANDCODE_API_URL: z.url().default("https://api.commandcode.ai/provider/v1"),
  OPENROUTER_API_URL: z.url().default("https://openrouter.ai/api/v1"),
  /**
   * Set only by compose.test.yaml: lets the provider addresses point at the mock servers. NODE_ENV cannot say this,
   * because the built Next.js server always sets it to production.
   */
  MOCK_PROVIDERS: bool(false),
  /** Overrides the model the Owner picks for OpenAI on the Settings page. The other providers have no such setting. */
  AI_MODEL: optionalText,

  BACKUP_DIR: z.string().default("/backups"),
  BACKUP_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
});

export type Config = z.output<typeof configSchema>;

/** Real people sign in and post through these addresses, so a mock is accepted only from the automated tests. */
function providerIssues(cfg: Config): { variable: string; problem: string }[] {
  const publicStudio = !isLocalAddress(cfg.APP_URL);
  const issues: { variable: string; problem: string }[] = [];
  if (cfg.MOCK_PROVIDERS && publicStudio) {
    issues.push({
      variable: "MOCK_PROVIDERS",
      problem: "is for the automated tests, remove it on a real Studio",
    });
  }
  if (cfg.MOCK_PROVIDERS && !publicStudio) return issues;
  for (const variable of PROVIDER_URLS) {
    const address = cfg[variable];
    if (!address || !isLocalAddress(address)) continue;
    issues.push({
      variable,
      problem:
        "points at this machine or a local name; use the real service (mocks are for the automated tests)",
    });
  }
  return issues;
}

/**
 * Validates the environment. Throws a ConfigError naming every invalid variable;
 * messages describe the rule broken and never echo the value.
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = configSchema.safeParse(env);
  const issues: { variable: string; problem: string }[] = [];
  if (!result.success) {
    for (const issue of result.error.issues) {
      const variable = String(issue.path[0] ?? "environment");
      const problem =
        issue.code === "invalid_type" && env[variable] === undefined ? "is required" : issue.message;
      issues.push({ variable, problem });
    }
  }
  const nodeEnv = env.NODE_ENV ?? "development";
  if (nodeEnv === "production" && !env.OWNER_EMAIL?.trim()) {
    issues.push({ variable: "OWNER_EMAIL", problem: "is required in production to create the first Owner" });
  }
  if (result.success) issues.push(...providerIssues(result.data));
  if (issues.length > 0 || !result.success) throw new ConfigError(issues);
  return result.data;
}

let cached: Config | undefined;

/** Loads and caches the process configuration. */
export function config(): Config {
  cached ??= loadConfig();
  return cached;
}

export function resetConfigForTests(): void {
  cached = undefined;
}
