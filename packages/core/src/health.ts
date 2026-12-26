import nodemailer from "nodemailer";
import postgres from "postgres";
import type { Config } from "./config";

export type CheckName = "database" | "storage" | "mail";
export type Check = () => Promise<void>;
export type ReadinessReport = { ready: boolean; checks: Record<string, "ok" | "failed"> };

const DEFAULT_TIMEOUT_MS = 3_000;

function withTimeout(check: Check, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
    check().then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/**
 * Runs every check in parallel. The report names each check and whether it passed,
 * never the error text, so the public endpoint reveals no hosts or credentials.
 */
export async function runReadiness(
  checks: Partial<Record<CheckName, Check>>,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<ReadinessReport> {
  const entries = Object.entries(checks) as [CheckName, Check][];
  const results = await Promise.allSettled(entries.map(([, check]) => withTimeout(check, timeoutMs)));
  const report: ReadinessReport = { ready: true, checks: {} };
  results.forEach((result, index) => {
    const [name] = entries[index]!;
    report.checks[name] = result.status === "fulfilled" ? "ok" : "failed";
    if (result.status === "rejected") report.ready = false;
  });
  return report;
}

export function databaseCheck(databaseUrl: string): Check {
  return async () => {
    const sql = postgres(databaseUrl, { max: 1, connect_timeout: 2, idle_timeout: 1, onnotice: () => {} });
    try {
      await sql`select 1`;
    } finally {
      await sql.end({ timeout: 1 });
    }
  };
}

/**
 * Storage is reachable when the S3 endpoint answers HTTP. S3 services answer an unsigned
 * request at the root with 403, 404 or 501, all of which mean "up"; only gateway errors mean down.
 * Bucket access is checked when files are stored.
 */
export function storageCheck(endpoint: string): Check {
  return async () => {
    const response = await fetch(endpoint, { method: "HEAD", signal: AbortSignal.timeout(2_500) });
    if ([502, 503, 504].includes(response.status)) throw new Error(`storage answered ${response.status}`);
  };
}

export function mailCheck(
  config: Pick<Config, "SMTP_HOST" | "SMTP_PORT" | "SMTP_SECURE" | "SMTP_USER" | "SMTP_PASSWORD">,
): Check {
  return async () => {
    const transport = nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: config.SMTP_SECURE,
      auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD ?? "" } : undefined,
      connectionTimeout: 2_500,
    });
    try {
      await transport.verify();
    } finally {
      transport.close();
    }
  };
}

export function defaultChecks(config: Config): Record<CheckName, Check> {
  return {
    database: databaseCheck(config.DATABASE_URL),
    storage: storageCheck(config.S3_ENDPOINT),
    mail: mailCheck(config),
  };
}
