const REMOVED = "[removed]";

/** Field names whose values are secrets or file contents and must never reach the log. */
const SECRET_KEY =
  /token|secret|password|passwd|authorization|cookie|credential|api[-_]?key|private[-_]?key|signature|otp|verifier|^code$|^codes$/i;
const CONTENT_KEY = /^(content|contents|file_?content|data|buffer|base64|body_?bytes)$/i;

const BEARER = /\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{6,}/g;

function scrubText(value: string): string {
  return value.replace(BEARER, (_match, scheme: string) => `${scheme} ${REMOVED}`);
}

function scrub(value: unknown): unknown {
  if (typeof value === "string") return scrubText(value);
  if (value === null || typeof value !== "object") return value;
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) return REMOVED;
  if (Array.isArray(value)) return value.map(scrub);
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    out[key] = SECRET_KEY.test(key) || CONTENT_KEY.test(key) ? REMOVED : scrub(inner);
  }
  return out;
}

/** Returns a copy of `details` with secrets, sign-in codes and file contents replaced. */
export function sanitizeDetails<T extends Record<string, unknown>>(details: T): Record<keyof T, unknown> {
  return scrub(details) as Record<keyof T, unknown>;
}
