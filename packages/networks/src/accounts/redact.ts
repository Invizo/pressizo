/**
 * Removes anything that looks like a credential from text that may be logged, stored or shown.
 * Known secrets are removed by value; common shapes (Authorization headers, token query and form fields)
 * and long opaque strings are removed by pattern.
 */
const FIELD =
  /((?:access_token|refresh_token|client_secret|code_verifier|app_?password|password|authorization|fb_exchange_token|code)["']?\s*[=:]\s*["']?)(?:Bearer\s+|Basic\s+)?[^\s"'&,}]+/gi;
const SCHEME = /\b(Bearer|Basic|OAuth)\s+[A-Za-z0-9._~+/=-]{8,}/g;
const OPAQUE = /[A-Za-z0-9_\-.~+/]{32,}={0,2}/g;

export const REDACTED = "[removed]";

export function redactSecrets(text: string, known: Iterable<string | undefined | null> = []): string {
  let out = text;
  for (const secret of known) {
    if (secret && secret.length >= 6) out = out.split(secret).join(REDACTED);
  }
  return out.replace(SCHEME, `$1 ${REDACTED}`).replace(FIELD, `$1${REDACTED}`).replace(OPAQUE, REDACTED);
}
