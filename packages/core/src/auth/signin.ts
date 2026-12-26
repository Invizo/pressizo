import { and, desc, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { members, signInAttempts, signInLockouts } from "../db/schema";
import { authErrorCode, authFor, clientHeaders, MEMBER_NO_ACCESS, MEMBER_WAITING } from "./better-auth";
import { issueCode, takeCode, type CodePurpose } from "./codes";
import { clock, type AuthDeps } from "./deps";
import {
  codeMailText,
  lockoutMailText,
  MAIL_SUBJECT_CODE,
  MAIL_SUBJECT_LOCKOUT,
  MAIL_SUBJECT_RESET_CODE,
  MAIL_SUBJECT_UNCONFIRMED,
  MAIL_SUBJECT_WAITING,
  resetCodeText,
  signInMessages,
  unconfirmedText,
  waitingText,
} from "./messages";
import {
  CODE_LENGTH,
  CODE_TTL_MS,
  FAILURE_WINDOW_MS,
  LOCKOUT_AFTER_FAILURES,
  LOCKOUT_MS,
  MAX_REQUESTS_PER_ADDRESS,
  MAX_REQUESTS_PER_IP,
  MINUTE_MS,
  PASSWORD_MAX,
  REQUEST_WINDOW_MS,
} from "./policy";
import { createSession, sessionOf } from "./sessions";

export type RequestResult =
  | { status: "sent" }
  | { status: "invalid"; message: string }
  | { status: "limited" | "locked"; minutesToWait: number; message: string };

export type VerifyFailure = {
  ok: false;
  reason: "invalid" | "wrong" | "expired" | "void" | "locked" | "waiting" | "no_access";
  message: string;
  minutesToWait?: number;
};
export type VerifyResult = { ok: true; token: string; memberId: string } | VerifyFailure;

/** What the route returns, plus work that finishes after the response (sending mail). */
export type Outcome<T> = { result: T; settled: Promise<void> };

const emailSchema = z.email();

export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}

export function normalizeCode(input: string): string {
  return input.replace(/[\s-]/g, "");
}

export const isEmail = (value: string): boolean => emailSchema.safeParse(value).success;
export const isCode = (value: string): boolean => new RegExp(`^\\d{${CODE_LENGTH}}$`).test(value);

/** A registration whose address nobody has proven. It holds nothing and never stands in the way of the real owner. */
export const unconfirmed = and(eq(members.status, "pending"), eq(members.emailVerified, false))!;

export async function memberByEmail(deps: AuthDeps, email: string) {
  const [member] = await deps.db
    .select({
      id: members.id,
      name: members.name,
      status: members.status,
      emailVerified: members.emailVerified,
    })
    .from(members)
    .where(eq(members.email, email));
  return member ?? null;
}
type KnownMember = Awaited<ReturnType<typeof memberByEmail>>;

const minutesUntil = (target: Date, now: Date): number =>
  Math.max(1, Math.ceil((target.getTime() - now.getTime()) / MINUTE_MS));

/** Minutes left on a lockout for this address, or null when it is not locked. */
async function lockoutMinutes(db: Pick<Db, "select">, email: string, now: Date): Promise<number | null> {
  const [row] = await db
    .select({ lockedUntil: signInLockouts.lockedUntil })
    .from(signInLockouts)
    .where(eq(signInLockouts.email, email));
  return row && row.lockedUntil.getTime() > now.getTime() ? minutesUntil(row.lockedUntil, now) : null;
}

/** Minutes until a request slot frees up, or null while the count is under the limit. */
async function requestWaitMinutes(
  tx: Pick<Db, "select">,
  column: "email" | "ip",
  value: string,
  limit: number,
  now: Date,
): Promise<number | null> {
  const rows = await tx
    .select({ createdAt: signInAttempts.createdAt })
    .from(signInAttempts)
    .where(
      and(
        eq(signInAttempts[column], value),
        eq(signInAttempts.kind, "code_requested"),
        gt(signInAttempts.createdAt, new Date(now.getTime() - REQUEST_WINDOW_MS)),
      ),
    )
    .orderBy(desc(signInAttempts.createdAt))
    .limit(limit);
  if (rows.length < limit) return null;
  return minutesUntil(new Date(rows[limit - 1]!.createdAt.getTime() + REQUEST_WINDOW_MS), now);
}

function lockKey(email: string) {
  return sql`select pg_advisory_xact_lock(hashtext(${"sign-in:" + email}))`;
}

/**
 * Counts one emailed code for an address, whatever it is for. Returns the minutes to wait once there were too many.
 */
export async function reserveCodeRequest(
  deps: AuthDeps,
  input: { email: string; ip: string | null; memberId: string | null; action: string },
): Promise<number | null> {
  const { email, ip, memberId } = input;
  const now = clock(deps);
  return deps.db.transaction(async (tx) => {
    await tx.execute(lockKey(email));
    const byAddress = await requestWaitMinutes(tx, "email", email, MAX_REQUESTS_PER_ADDRESS, now);
    const byIp = ip ? await requestWaitMinutes(tx, "ip", ip, MAX_REQUESTS_PER_IP, now) : null;
    const waitMinutes = Math.max(byAddress ?? 0, byIp ?? 0);
    if (waitMinutes > 0) {
      await record(tx, {
        action: "signin.code_refused",
        memberId,
        actorEmail: email,
        ip,
        details: { reason: "too many requests" },
      });
      return waitMinutes;
    }
    await tx.insert(signInAttempts).values({ email, ip, kind: "code_requested", createdAt: now });
    await record(tx, { action: input.action, memberId, actorEmail: email, ip });
    return null;
  });
}

const done = <T>(result: T): Outcome<T> => ({ result, settled: Promise.resolve() });

/** The answer to give when an address is locked or asked too often, else null. */
export async function refusedRequest(
  deps: AuthDeps,
  input: { email: string; ip: string | null; memberId: string | null; action: string },
): Promise<RequestResult | null> {
  const lockedFor = await lockoutMinutes(deps.db, input.email, clock(deps));
  if (lockedFor !== null) {
    return { status: "locked", minutesToWait: lockedFor, message: signInMessages.locked(lockedFor) };
  }
  const wait = await reserveCodeRequest(deps, input);
  return wait === null
    ? null
    : { status: "limited", minutesToWait: wait, message: signInMessages.requestLimit(wait) };
}

export const mailQuietly = (
  deps: AuthDeps,
  mail: { to: string; subject: string; text: string },
): Promise<void> => deps.mailer.send(mail).catch(() => undefined);

const REQUESTS = {
  "sign-in": { action: "signin.code_requested", subject: MAIL_SUBJECT_CODE, text: codeMailText },
  "forget-password": {
    action: "signin.reset_requested",
    subject: MAIL_SUBJECT_RESET_CODE,
    text: resetCodeText,
  },
} as const;

/**
 * Issues a code to sign in, or to set a new password. Unknown, suspended and removed addresses go through the same
 * steps and get the same answer: a code is stored for them too, it is just never mailed and can never sign anyone in.
 * Mail is sent after the answer is ready (`settled`), so the answer's timing does not depend on SMTP.
 */
export async function requestCode(
  deps: AuthDeps,
  input: { email: string; ip?: string | null; purpose?: keyof typeof REQUESTS },
): Promise<Outcome<RequestResult>> {
  const email = normalizeEmail(input.email);
  if (!isEmail(email)) return done({ status: "invalid", message: signInMessages.invalidEmail });
  const purpose = input.purpose ?? "sign-in";
  const { action, subject, text } = REQUESTS[purpose];
  const member = await memberByEmail(deps, email);
  const active = member?.status === "active";
  const refusal = await refusedRequest(deps, {
    email,
    ip: input.ip ?? null,
    memberId: active ? member.id : null,
    action,
  });
  if (refusal) return done(refusal);

  const code = await issueCode(deps, purpose, email);
  let settled: Promise<void> = Promise.resolve();
  if (active) {
    settled = mailQuietly(deps, { to: email, subject, text: text(code, CODE_TTL_MS / MINUTE_MS) });
  } else if (member?.status === "pending") {
    settled = mailQuietly(
      deps,
      member.emailVerified
        ? { to: email, subject: MAIL_SUBJECT_WAITING, text: waitingText() }
        : { to: email, subject: MAIL_SUBJECT_UNCONFIRMED, text: unconfirmedText(deps.appUrl) },
    );
  }
  return { result: { status: "sent" }, settled };
}

/** Counts and records a wrong entry, and locks the address when there were too many within the hour. */
export async function recordFailure(
  deps: AuthDeps,
  input: {
    email: string;
    ip: string | null;
    member: KnownMember;
    reason: VerifyFailure["reason"];
    message: string;
    via?: string;
  },
): Promise<Outcome<VerifyFailure>> {
  const { email, ip, member, reason, message } = input;
  const now = clock(deps);
  const memberId = member?.status === "active" ? member.id : null;
  const minutes = LOCKOUT_MS / MINUTE_MS;
  const lockedNow = await deps.db.transaction(async (tx) => {
    await tx.execute(lockKey(email));
    await record(tx, {
      action: "signin.failed",
      memberId,
      actorEmail: email,
      ip,
      details: { reason, ...(input.via ? { via: input.via } : {}) },
    });
    await tx.insert(signInAttempts).values({ email, ip, kind: "code_failed", createdAt: now });
    const failed = and(eq(signInAttempts.email, email), eq(signInAttempts.kind, "code_failed"));
    const [{ failures } = { failures: 0 }] = await tx
      .select({ failures: sql<number>`count(*)::int` })
      .from(signInAttempts)
      .where(and(failed, gt(signInAttempts.createdAt, new Date(now.getTime() - FAILURE_WINDOW_MS))));
    if (failures < LOCKOUT_AFTER_FAILURES) return false;
    const lockedUntil = new Date(now.getTime() + LOCKOUT_MS);
    await tx
      .insert(signInLockouts)
      .values({ email, lockedUntil, createdAt: now })
      .onConflictDoUpdate({ target: signInLockouts.email, set: { lockedUntil, createdAt: now } });
    // Counting starts again once the lockout ends.
    await tx.delete(signInAttempts).where(failed);
    await record(tx, { action: "signin.lockout", memberId, actorEmail: email, ip, details: { minutes } });
    return true;
  });
  if (!lockedNow) return done({ ok: false, reason, message });
  return {
    result: {
      ok: false,
      reason: "locked",
      message: signInMessages.locked(minutes),
      minutesToWait: minutes,
    },
    settled: memberId
      ? mailQuietly(deps, { to: email, subject: MAIL_SUBJECT_LOCKOUT, text: lockoutMailText(minutes) })
      : Promise.resolve(),
  };
}

/** The refusal for an address that is locked right now, else null. */
export async function refusedWhileLocked(
  deps: AuthDeps,
  email: string,
  ip: string | null,
): Promise<VerifyFailure | null> {
  const lockedFor = await lockoutMinutes(deps.db, email, clock(deps));
  if (lockedFor === null) return null;
  await record(deps.db, { action: "signin.failed", actorEmail: email, ip, details: { reason: "locked" } });
  return {
    ok: false,
    reason: "locked",
    message: signInMessages.locked(lockedFor),
    minutesToWait: lockedFor,
  };
}

/** Checks a code someone typed. A wrong one counts toward the lockout of the address. */
export async function checkEnteredCode(
  deps: AuthDeps,
  purpose: CodePurpose,
  input: { email: string; code: string; ip: string | null; member: KnownMember },
): Promise<Outcome<{ ok: true } | VerifyFailure>> {
  const taken = await takeCode(deps, purpose, input.email, input.code);
  if (taken.ok) return done(taken);
  return recordFailure(deps, { ...input, reason: taken.reason, message: taken.message });
}

/** Notes a sign-in that worked, for the Team page and the activity log. */
export async function recordSignIn(
  deps: AuthDeps,
  input: {
    memberId: string;
    email: string;
    name: string;
    sessionId: string;
    ip: string | null;
    via?: string;
  },
): Promise<void> {
  await deps.db
    .update(members)
    .set({ lastSignInAt: clock(deps) })
    .where(eq(members.id, input.memberId));
  await record(deps.db, {
    action: "signin.succeeded",
    memberId: input.memberId,
    actorEmail: input.email,
    actorName: input.name || null,
    targetType: "session",
    targetId: input.sessionId,
    ip: input.ip,
    details: input.via ? { via: input.via } : undefined,
  });
}

/** Signs in with an emailed code. Each failure is counted and recorded; a success creates the session. */
export async function verifyCode(
  deps: AuthDeps,
  input: { email: string; code: string; ip?: string | null; userAgent?: string | null },
): Promise<Outcome<VerifyResult>> {
  const email = normalizeEmail(input.email);
  const code = normalizeCode(input.code);
  const ip = input.ip ?? null;
  if (!isEmail(email)) return done({ ok: false, reason: "invalid", message: signInMessages.invalidEmail });
  if (!isCode(code)) return done({ ok: false, reason: "invalid", message: signInMessages.invalidCode });
  const locked = await refusedWhileLocked(deps, email, ip);
  if (locked) return done(locked);

  const member = await memberByEmail(deps, email);
  const checked = await checkEnteredCode(deps, "sign-in", { email, code, ip, member });
  if (!checked.result.ok) return { result: checked.result, settled: checked.settled };
  if (member?.status !== "active") {
    // Suspended since the code was mailed, or a stranger who guessed a code that was never sent.
    return recordFailure(deps, { email, ip, member, reason: "wrong", message: signInMessages.wrong });
  }
  const { token, session } = await createSession(deps, {
    memberId: member.id,
    ip,
    userAgent: input.userAgent,
  });
  await recordSignIn(deps, { memberId: member.id, email, name: member.name, sessionId: session.id, ip });
  return done({ ok: true, token, memberId: member.id });
}

/**
 * Signs in with a password. A wrong password and an unknown address get the same answer after the same work; what
 * state an account is in is said only to someone who typed its right password.
 */
export async function signInWithPassword(
  deps: AuthDeps,
  input: { email: string; password: string; ip?: string | null; userAgent?: string | null },
): Promise<Outcome<VerifyResult>> {
  const email = normalizeEmail(input.email);
  const ip = input.ip ?? null;
  if (!isEmail(email)) return done({ ok: false, reason: "invalid", message: signInMessages.invalidEmail });
  const locked = await refusedWhileLocked(deps, email, ip);
  if (locked) return done(locked);
  const member = await memberByEmail(deps, email);
  const wrong = () =>
    recordFailure(deps, {
      email,
      ip,
      member,
      reason: "wrong",
      message: signInMessages.wrongPassword,
      via: "password",
    });
  if (!input.password || input.password.length > PASSWORD_MAX) return wrong();
  let token: string;
  try {
    ({ token } = await authFor(deps).api.signInEmail({
      body: { email, password: input.password },
      headers: clientHeaders(input),
    }));
  } catch (error) {
    const stop = (reason: VerifyFailure["reason"], message: string) =>
      done({ ok: false, reason, message } as const);
    switch (authErrorCode(error)) {
      // "Not confirmed yet", said out loud, would tell anyone who registers an address whether it had an account.
      case "INVALID_EMAIL_OR_PASSWORD":
      case "EMAIL_NOT_VERIFIED":
        return wrong();
      case MEMBER_WAITING:
        return stop("waiting", signInMessages.waiting);
      case MEMBER_NO_ACCESS:
        return stop("no_access", signInMessages.noAccess);
      default:
        throw error;
    }
  }
  const session = await sessionOf(deps, token);
  await recordSignIn(deps, {
    memberId: session.memberId,
    email,
    name: member?.name ?? "",
    sessionId: session.id,
    ip,
    via: "password",
  });
  return done({ ok: true, token, memberId: session.memberId });
}
