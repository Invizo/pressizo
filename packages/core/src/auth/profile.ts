import { and, eq, not } from "drizzle-orm";
import { z } from "zod";
import { record } from "../activity/record";
import { emailChanges, invites, members } from "../db/schema";
import { consume, LIMITS, rateLimitedResponse, type LimitRule } from "../rate-limit/limiter";
import type { GuardSession } from "../rbac/authorize";
import { cleanBio } from "./bio";
import { voidCodes } from "./codes";
import { clock, type AuthDeps } from "./deps";
import { generateCode, hmac, safeEqual } from "./hash";
import {
  clientIp,
  codeRequestResponse,
  failureResponse,
  jsonResponse,
  readJson,
  refusedInPreview,
  requireSessionMutation,
} from "./http";
import {
  emailChangedText,
  emailChangeCodeText,
  MAIL_SUBJECT_EMAIL_CHANGED,
  MAIL_SUBJECT_EMAIL_CODE,
  profileMessages,
  signInMessages,
} from "./messages";
import { cleanName } from "./names";
import { passwordMatches, passwordProblem, savePassword } from "./passwords";
import { CODE_TTL_MS, MAX_WRONG_ENTRIES_PER_CODE, MINUTE_MS } from "./policy";
import { revokeAllSessions, type ResolvedSession } from "./sessions";
import {
  checkEnteredCode,
  isCode,
  memberByEmail,
  normalizeCode,
  normalizeEmail,
  refusedWhileLocked,
  requestCode,
  unconfirmed,
} from "./signin";

/**
 * A signed-in member changing their own name or address. Every handler takes the member from the session, never from
 * the request, so no one can change anyone else's row. Role and app access are not here (team/members.ts).
 */

/** The checks before any change to one's own profile. The body is left unread. */
export async function startProfileChange(deps: AuthDeps, request: Request) {
  const checked = await requireSessionMutation(deps, request);
  if ("response" in checked) return checked;
  const inPreview = refusedInPreview(checked.resolved);
  if (inPreview) return { response: inPreview };
  const limited = await consume(deps.db, LIMITS.memberChanges, checked.resolved.member.id, clock(deps));
  if (!limited.allowed) return { response: rateLimitedResponse(limited.retryAfterSeconds) };
  return { resolved: checked.resolved, ip: clientIp(request.headers, deps.trustProxy) };
}

async function start(deps: AuthDeps, request: Request) {
  const started = await startProfileChange(deps, request);
  // An unreadable body has no fields, and every handler refuses that.
  return "response" in started ? started : { ...started, body: (await readJson(request)) ?? {} };
}

export const refused = (status: number, error: string, message: string) =>
  jsonResponse(status, { error, message });

export const who = ({ member }: Pick<GuardSession, "member">, ip: string | null) => ({
  memberId: member.id,
  actorEmail: member.email,
  actorName: member.name,
  targetType: "member",
  targetId: member.id,
  ip,
});

/** An empty name is allowed: the Studio then shows the email address. Records made earlier keep the name they have. */
export async function handleSetName(deps: AuthDeps, request: Request): Promise<Response> {
  const started = await start(deps, request);
  if ("response" in started) return started.response;
  const { resolved, body, ip } = started;
  const result = await setOwnName(deps, resolved, ip, body.name);
  return result.ok
    ? jsonResponse(200, { name: result.name })
    : refused(result.status, result.code, result.message);
}

/** Saves the name of the member the session belongs to. */
export async function setOwnName(
  deps: AuthDeps,
  session: Pick<GuardSession, "member">,
  ip: string | null,
  value: unknown,
): Promise<{ ok: true; name: string } | { ok: false; status: 400; code: "invalid_name"; message: string }> {
  const name = cleanName(value);
  if (name === null) return { ok: false, status: 400, code: "invalid_name", message: profileMessages.name };
  if (name !== session.member.name) {
    await deps.db
      .update(members)
      .set({ name, updatedAt: clock(deps) })
      .where(eq(members.id, session.member.id));
    await record(deps.db, {
      action: "member.name_changed",
      ...who(session, ip),
      details: { from: session.member.name || null, to: name || null },
    });
  }
  return { ok: true, name };
}

/** What the member says about themselves as an author. */
export async function ownBio(
  deps: Pick<AuthDeps, "db">,
  { member }: Pick<GuardSession, "member">,
): Promise<string> {
  const [row] = await deps.db.select({ bio: members.bio }).from(members).where(eq(members.id, member.id));
  return row?.bio ?? "";
}

export async function handleSetBio(deps: AuthDeps, request: Request): Promise<Response> {
  const started = await start(deps, request);
  if ("response" in started) return started.response;
  const result = await setOwnBio(deps, started.resolved, started.ip, started.body.bio);
  return result.ok
    ? jsonResponse(200, { bio: result.bio })
    : refused(result.status, result.code, result.message);
}

/** Saves the bio of the member the session belongs to. Websites with Author names on show it, with the picture. */
export async function setOwnBio(
  deps: AuthDeps,
  session: Pick<GuardSession, "member">,
  ip: string | null,
  value: unknown,
): Promise<{ ok: true; bio: string } | { ok: false; status: 400; code: "invalid_bio"; message: string }> {
  const clean = cleanBio(value);
  if (!clean.ok)
    return {
      ok: false,
      status: 400,
      code: "invalid_bio",
      message: clean.reason === "address" ? profileMessages.bioAddress : profileMessages.bio,
    };
  const { bio } = clean;
  if (bio !== (await ownBio(deps, session))) {
    await deps.db
      .update(members)
      .set({ bio, updatedAt: clock(deps) })
      .where(eq(members.id, session.member.id));
    await record(deps.db, { action: "member.bio_changed", ...who(session, ip) });
  }
  return { ok: true, bio };
}

const hashChangeCode = (secret: string, memberId: string, sessionId: string, email: string, code: string) =>
  hmac(secret, "email-change-code", `${memberId}\0${sessionId}\0${email}\0${code}`);

async function overLimit(
  deps: AuthDeps,
  limits: readonly (readonly [LimitRule, string | null])[],
): Promise<Response | null> {
  for (const [rule, key] of limits) {
    if (!key) continue;
    const result = await consume(deps.db, rule, key, clock(deps));
    if (!result.allowed) {
      const minutes = Math.max(1, Math.ceil(result.retryAfterSeconds / 60));
      return refused(429, "limited", profileMessages.tooMany(minutes));
    }
  }
  return null;
}

/** The address a code from this session is waiting for, or null. */
export async function pendingEmail(deps: AuthDeps, session: ResolvedSession): Promise<string | null> {
  const [row] = await deps.db.select().from(emailChanges).where(eq(emailChanges.memberId, session.member.id));
  return row && row.sessionId === session.session.id && row.expiresAt > clock(deps) ? row.newEmail : null;
}

/**
 * Mails a code to the new address. The old one stays in use. The answer is the same for an address that belongs to
 * someone else, which is mailed nothing, and the mail is sent after the answer so its timing says nothing either.
 */
export async function handleRequestEmail(deps: AuthDeps, request: Request): Promise<Response> {
  const started = await start(deps, request);
  if ("response" in started) return started.response;
  const { resolved, body, ip } = started;
  const email = typeof body.email === "string" ? normalizeEmail(body.email.slice(0, 320)) : "";
  if (!z.email().safeParse(email).success) return refused(400, "invalid_email", signInMessages.invalidEmail);
  if (email === resolved.member.email) return refused(400, "same_email", profileMessages.sameEmail);
  const limited = await overLimit(deps, [
    [LIMITS.emailChangeMember, resolved.member.id],
    [LIMITS.emailChangeIp, ip],
    [LIMITS.emailChangeAddress, email],
  ]);
  if (limited) return limited;

  const now = clock(deps);
  const code = generateCode();
  const change = {
    sessionId: resolved.session.id,
    newEmail: email,
    codeHash: hashChangeCode(deps.secret, resolved.member.id, resolved.session.id, email, code),
    wrongAttempts: 0,
    createdAt: now,
    expiresAt: new Date(now.getTime() + CODE_TTL_MS),
  };
  await deps.db
    .insert(emailChanges)
    .values({ memberId: resolved.member.id, ...change })
    .onConflictDoUpdate({ target: emailChanges.memberId, set: change });
  await record(deps.db, {
    action: "member.email_change_requested",
    ...who(resolved, ip),
    details: { to: email },
  });
  const [taken] = await deps.db
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.email, email), not(unconfirmed)));
  if (!taken) {
    void deps.mailer
      .send({
        to: email,
        subject: MAIL_SUBJECT_EMAIL_CODE,
        text: emailChangeCodeText(code, CODE_TTL_MS / MINUTE_MS),
      })
      .catch(() => undefined);
  }
  return jsonResponse(200, { pending: email });
}

export async function handleCancelEmail(deps: AuthDeps, request: Request): Promise<Response> {
  const started = await start(deps, request);
  if ("response" in started) return started.response;
  await deps.db.delete(emailChanges).where(eq(emailChanges.memberId, started.resolved.member.id));
  return jsonResponse(200, { pending: null });
}

/**
 * Changes the address when the code is right. The member's other sessions end, open sign-in codes for both addresses
 * and invites to the new one stop working, and the old address is told.
 */
export async function handleConfirmEmail(deps: AuthDeps, request: Request): Promise<Response> {
  const started = await start(deps, request);
  if ("response" in started) return started.response;
  const { resolved, body, ip } = started;
  const code = typeof body.code === "string" ? normalizeCode(body.code.slice(0, 20)) : "";
  if (!isCode(code)) return refused(400, "invalid", signInMessages.invalidCode);
  const limited = await overLimit(deps, [[LIMITS.emailChangeEntry, resolved.member.id]]);
  if (limited) return limited;

  const { id: memberId, email: oldEmail } = resolved.member;
  const now = clock(deps);
  const outcome = await deps.db.transaction(async (tx) => {
    const own = eq(emailChanges.memberId, memberId);
    const [change] = await tx.select().from(emailChanges).where(own).for("update");
    if (!change || change.sessionId !== resolved.session.id) return { failed: profileMessages.codeGone };
    if (change.expiresAt <= now) return { failed: signInMessages.expired };
    const { newEmail } = change;
    const hash = hashChangeCode(deps.secret, memberId, resolved.session.id, newEmail, code);
    if (!safeEqual(change.codeHash, hash)) {
      const wrong = change.wrongAttempts + 1;
      const cancelled = wrong >= MAX_WRONG_ENTRIES_PER_CODE;
      if (cancelled) await tx.delete(emailChanges).where(own);
      else await tx.update(emailChanges).set({ wrongAttempts: wrong }).where(own);
      await record(tx, { action: "member.email_change_failed", ...who(resolved, ip) });
      return { failed: cancelled ? signInMessages.voidedByWrongEntries : signInMessages.wrong };
    }
    await tx.delete(emailChanges).where(own);
    // Taken since the code was sent. Two changes to one address at the same moment are stopped by the unique index.
    await tx.delete(members).where(and(eq(members.email, newEmail), unconfirmed));
    const [taken] = await tx.select({ id: members.id }).from(members).where(eq(members.email, newEmail));
    if (taken) return { failed: profileMessages.codeGone };
    await tx.update(members).set({ email: newEmail, updatedAt: now }).where(eq(members.id, memberId));
    await voidCodes(tx, [oldEmail, newEmail]);
    await tx
      .update(invites)
      .set({ status: "revoked" })
      .where(and(eq(invites.email, newEmail), eq(invites.status, "pending")));
    await revokeAllSessions({ ...deps, db: tx as unknown as AuthDeps["db"] }, memberId, resolved.session.id);
    await record(tx, {
      action: "member.email_changed",
      ...who(resolved, ip),
      actorEmail: newEmail,
      details: { from: oldEmail, to: newEmail },
    });
    return { email: newEmail };
  });
  if ("failed" in outcome) return refused(400, "code_refused", outcome.failed!);
  void deps.mailer
    .send({ to: oldEmail, subject: MAIL_SUBJECT_EMAIL_CHANGED, text: emailChangedText(outcome.email) })
    .catch(() => undefined);
  return jsonResponse(200, { email: outcome.email });
}

/** Mails a code to the member's own address, for a first password or when the present one is forgotten. */
export async function handleRequestPasswordCode(deps: AuthDeps, request: Request): Promise<Response> {
  const started = await start(deps, request);
  if ("response" in started) return started.response;
  const outcome = await requestCode(deps, {
    email: started.resolved.member.email,
    ip: started.ip,
    purpose: "forget-password",
  });
  void outcome.settled;
  return codeRequestResponse(outcome.result);
}

/**
 * Sets or changes the member's password. A session alone is not enough, since it may be someone else at an open
 * laptop: it takes the present password, or a code from the member's inbox.
 */
export async function handleSetPassword(deps: AuthDeps, request: Request): Promise<Response> {
  const started = await start(deps, request);
  if ("response" in started) return started.response;
  const { resolved, body, ip } = started;
  const { id, email, name } = resolved.member;
  const password = typeof body.password === "string" ? body.password : "";
  const problem = passwordProblem(password);
  if (problem) return refused(400, "invalid_password", problem);

  if (typeof body.code === "string") {
    const code = normalizeCode(body.code.slice(0, 20));
    if (!isCode(code)) return refused(400, "invalid", signInMessages.invalidCode);
    const locked = await refusedWhileLocked(deps, email, ip);
    if (locked) return failureResponse(locked);
    const member = await memberByEmail(deps, email);
    const checked = await checkEnteredCode(deps, "forget-password", { email, code, ip, member });
    void checked.settled;
    // 400, not 401: the member is still signed in, only the code is wrong.
    if (!checked.result.ok) return refused(400, checked.result.reason, checked.result.message);
  } else {
    const limited = await overLimit(deps, [[LIMITS.passwordEntry, id]]);
    if (limited) return limited;
    const current = typeof body.current === "string" ? body.current : "";
    if (!(await passwordMatches(deps, id, current))) {
      return refused(400, "wrong_password", profileMessages.passwordWrong);
    }
  }
  const { settled } = await savePassword(deps, { id, email, name }, password, {
    ip,
    keepSessionId: resolved.session.id,
  });
  void settled;
  return jsonResponse(200, { ok: true });
}
