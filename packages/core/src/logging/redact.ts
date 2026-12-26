/** Removes what must never reach a log line (spec platform-operations: logs and errors). Works on a copy. */

const SECRET_KEY =
  /(token|secret|password|passwd|authorization|cookie|api[-_]?key|private[-_]?key|signature|credential)/i;
const CODE_KEY = /^(otp|signincode|recoverycode|invitecode|verificationcode)$/i;
const EMAIL_KEY = /^(email|to|from|recipient|recipients|replyto)$|email$/i;
const CONTENT_KEY = /^(text|body|content|caption|maintext|drafttext|draftbody|alttext)$/i;

const REDACTED = "[redacted]";
const EMAIL = "[email]";
const CONTENT = "[content omitted]";

const EMAIL_IN_TEXT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** Free text: tokens, cookies, keys and addresses written into a message or an upstream error string. */
export function scrubText(text: string): string {
  return (
    text
      .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED)
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${REDACTED}`)
      // Database errors list the bound values (tokens, hashes, addresses) after "params:".
      .replace(/\bparams:[^\n]*/g, "params: [omitted]")
      .replace(/\bstudio_session=[^;\s]+/g, `studio_session=${REDACTED}`)
      .replace(
        /([?&;\s](?:access_token|refresh_token|id_token|token|code|client_secret|app_password|password|key|signature|sig)=)[^&\s"']+/gi,
        `$1${REDACTED}`,
      )
      // A secret written as JSON or as "name: value" inside an upstream error body.
      .replace(
        /(["']?(?:client_?secret|app_?secret|webhook_?secret|private_?key|app_?password|access_?token|refresh_?token|api_?key)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,}&"']+)/gi,
        `$1"${REDACTED}"`,
      )
      .replace(EMAIL_IN_TEXT, EMAIL)
  );
}

function scrubKeyed(key: string, value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (value === null || value === undefined) return value;
  if (SECRET_KEY.test(key)) return REDACTED;
  if (CODE_KEY.test(key)) return REDACTED;
  if (key.toLowerCase() === "code" && typeof value === "string" && /^\d{4,8}$/.test(value)) return REDACTED;
  if (typeof value === "string" || Array.isArray(value)) {
    if (EMAIL_KEY.test(key)) return EMAIL;
    if (CONTENT_KEY.test(key) && typeof value === "string" && value.length > 0) return CONTENT;
  }
  return scrubValue(value, seen, depth);
}

function scrubValue(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (typeof value === "string") return scrubText(value);
  if (typeof value !== "object" || value === null) return value;
  if (value instanceof Date) return value;
  if (seen.has(value) || depth > 6) return "[nested]";
  seen.add(value);
  if (value instanceof Error) {
    return {
      name: value.name,
      message: scrubText(value.message),
      stack: value.stack ? scrubText(value.stack) : undefined,
    };
  }
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, seen, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) out[key] = scrubKeyed(key, item, seen, depth + 1);
  return out;
}

export function scrub(value: unknown): unknown {
  return scrubValue(value, new WeakSet(), 0);
}
