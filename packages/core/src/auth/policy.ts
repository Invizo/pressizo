/** Every number the sign-in rules depend on, in one place (spec identity-auth). */
export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export const CODE_LENGTH = 6;
export const CODE_TTL_MS = 10 * MINUTE_MS;
export const MAX_WRONG_ENTRIES_PER_CODE = 5;
export const MAX_REQUESTS_PER_ADDRESS = 5;
export const MAX_REQUESTS_PER_IP = 20;
export const REQUEST_WINDOW_MS = HOUR_MS;
export const LOCKOUT_AFTER_FAILURES = 10;
export const FAILURE_WINDOW_MS = HOUR_MS;
export const LOCKOUT_MS = 15 * MINUTE_MS;

/** Length is what makes a password hard to guess, so there are no rules about digits or signs. */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

/** A registration whose address was never confirmed is dropped after this time. */
export const UNCONFIRMED_REGISTRATION_MS = DAY_MS;

export const ABSOLUTE_SESSION_MS = 30 * DAY_MS;
export const IDLE_SESSION_MS = 7 * DAY_MS;
/** lastUsedAt is written at most this often, so reads do not become writes. */
export const TOUCH_INTERVAL_MS = MINUTE_MS;

export const SESSION_COOKIE = "studio_session";
