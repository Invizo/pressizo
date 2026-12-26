import { and, eq, isNotNull } from "drizzle-orm";
import { record } from "../activity/record";
import type { Db } from "../db/client";
import { accounts, members } from "../db/schema";
import { authFor } from "./better-auth";
import type { AuthDeps } from "./deps";
import { MAIL_SUBJECT_PASSWORD_CHANGED, passwordChangedText, signInMessages } from "./messages";
import { PASSWORD_MAX, PASSWORD_MIN } from "./policy";
import { revokeAllSessions } from "./sessions";
import {
  checkEnteredCode,
  isCode,
  isEmail,
  mailQuietly,
  memberByEmail,
  normalizeCode,
  normalizeEmail,
  refusedWhileLocked,
  type Outcome,
  type VerifyFailure,
} from "./signin";

/** What is wrong with a new password, or null. Length only: longer beats odder. */
export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN) return signInMessages.passwordShort(PASSWORD_MIN);
  if (password.length > PASSWORD_MAX) return signInMessages.passwordLong(PASSWORD_MAX);
  return null;
}

const ownPassword = (memberId: string) =>
  and(eq(accounts.memberId, memberId), eq(accounts.providerId, "credential"));

export async function hasPassword(db: Pick<Db, "select">, memberId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(ownPassword(memberId), isNotNull(accounts.password)));
  return row !== undefined;
}

/** Whether this is the member's present password. Takes as long for a member who has none. */
export async function passwordMatches(deps: AuthDeps, memberId: string, password: string): Promise<boolean> {
  const { password: hasher, internalAdapter } = await authFor(deps).$context;
  if (password.length === 0 || password.length > PASSWORD_MAX) return false;
  const hash = (await internalAdapter.findCredentialAccount(memberId))?.password;
  if (!hash) {
    await hasher.hash(password);
    return false;
  }
  return hasher.verify({ hash, password });
}

/**
 * Stores a new password, signs the member's other browsers out and tells them by email. Every caller got here through
 * the inbox or a session, so the address counts as confirmed; without that, Better Auth would refuse the password.
 */
export async function savePassword(
  deps: AuthDeps,
  member: { id: string; email: string; name: string },
  password: string,
  options: { ip: string | null; keepSessionId?: string },
): Promise<{ settled: Promise<void> }> {
  const { password: hasher, internalAdapter } = await authFor(deps).$context;
  const hash = await hasher.hash(password);
  const before = await internalAdapter.findCredentialAccount(member.id);
  if (before) await internalAdapter.updatePassword(member.id, hash);
  else {
    await internalAdapter.createAccount({
      userId: member.id,
      providerId: "credential",
      accountId: member.id,
      password: hash,
    });
  }
  await deps.db.update(members).set({ emailVerified: true }).where(eq(members.id, member.id));
  const ended = await revokeAllSessions(deps, member.id, options.keepSessionId);
  await record(deps.db, {
    action: before ? "member.password_changed" : "member.password_set",
    memberId: member.id,
    actorEmail: member.email,
    actorName: member.name || null,
    targetType: "member",
    targetId: member.id,
    ip: options.ip,
    details: { sessionsEnded: ended },
  });
  return {
    settled: mailQuietly(deps, {
      to: member.email,
      subject: MAIL_SUBJECT_PASSWORD_CHANGED,
      text: passwordChangedText(),
    }),
  };
}

/** Takes the password away, so an account that comes back later starts without the old one. */
export async function removePassword(db: Pick<Db, "delete">, memberId: string): Promise<void> {
  await db.delete(accounts).where(ownPassword(memberId));
}

/** Forgot password: the emailed code plus a new password. Every browser is signed out; nobody is signed in by it. */
export async function resetPassword(
  deps: AuthDeps,
  input: { email: string; code: string; password: string; ip?: string | null },
): Promise<Outcome<{ ok: true } | VerifyFailure>> {
  const email = normalizeEmail(input.email);
  const code = normalizeCode(input.code);
  const ip = input.ip ?? null;
  const invalid = (message: string) => ({
    result: { ok: false, reason: "invalid", message } as const,
    settled: Promise.resolve(),
  });
  if (!isEmail(email)) return invalid(signInMessages.invalidEmail);
  if (!isCode(code)) return invalid(signInMessages.invalidCode);
  // Before the code is used up, so a password that is too short does not cost a new code.
  const problem = passwordProblem(input.password);
  if (problem) return invalid(problem);
  const locked = await refusedWhileLocked(deps, email, ip);
  if (locked) return { result: locked, settled: Promise.resolve() };

  const member = await memberByEmail(deps, email);
  const checked = await checkEnteredCode(deps, "forget-password", { email, code, ip, member });
  if (!checked.result.ok) return checked;
  if (member?.status !== "active") return invalid(signInMessages.void);
  const { settled } = await savePassword(deps, { id: member.id, email, name: member.name }, input.password, {
    ip,
  });
  return { result: { ok: true }, settled };
}
