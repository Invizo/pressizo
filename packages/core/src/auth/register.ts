import { and, eq, gt, lt } from "drizzle-orm";
import { record } from "../activity/record";
import { invites, members, roles } from "../db/schema";
import { notify } from "../notifications/notify";
import { applyInvite } from "../team/accept";
import { authErrorCode, authFor } from "./better-auth";
import { issueCode } from "./codes";
import { clock, type AuthDeps } from "./deps";
import {
  asksToJoinText,
  MAIL_SUBJECT_ASKS_TO_JOIN,
  MAIL_SUBJECT_REGISTER_CODE,
  MAIL_SUBJECT_REGISTERED_ALREADY,
  registerCodeText,
  registeredAlreadyText,
  signInMessages,
} from "./messages";
import { cleanName } from "./names";
import { passwordMatches, passwordProblem } from "./passwords";
import { CODE_TTL_MS, MINUTE_MS, UNCONFIRMED_REGISTRATION_MS } from "./policy";
import { createSession } from "./sessions";
import {
  checkEnteredCode,
  isCode,
  isEmail,
  mailQuietly,
  memberByEmail,
  normalizeCode,
  normalizeEmail,
  recordFailure,
  recordSignIn,
  refusedRequest,
  refusedWhileLocked,
  unconfirmed,
  type Outcome,
  type RequestResult,
  type VerifyFailure,
} from "./signin";

/** Creating an account. It opens nothing by itself: a person on the team, or an invite, gives the role. */

const invalid = (message: string) => ({
  result: { status: "invalid", message } as const,
  settled: Promise.resolve(),
});

/**
 * Step one: stores the account unconfirmed and mails a code. The page gets the same answer, after the same work, for an
 * address the Studio already knows; only the inbox learns the difference.
 */
export async function register(
  deps: AuthDeps,
  input: { name: string; email: string; password: string; ip?: string | null },
): Promise<Outcome<RequestResult>> {
  const email = normalizeEmail(input.email);
  const name = cleanName(input.name);
  if (!name) return invalid(signInMessages.nameNeeded);
  if (!isEmail(email)) return invalid(signInMessages.invalidEmail);
  const problem = passwordProblem(input.password);
  if (problem) return invalid(problem);

  const refusal = await refusedRequest(deps, {
    email,
    ip: input.ip ?? null,
    memberId: null,
    action: "register.requested",
  });
  if (refusal) return { result: refusal, settled: Promise.resolve() };

  // The newest attempt counts: whoever holds the inbox can always start over, whatever was typed before.
  await deps.db.delete(members).where(and(eq(members.email, email), unconfirmed));
  const tooOld = new Date(clock(deps).getTime() - UNCONFIRMED_REGISTRATION_MS);
  await deps.db.delete(members).where(and(unconfirmed, lt(members.createdAt, tooOld)));

  const known = await memberByEmail(deps, email);
  try {
    await authFor(deps).api.signUpEmail({ body: { name, email, password: input.password } });
  } catch (error) {
    // The same address twice at the same moment. The other request sends the code.
    if (authErrorCode(error) !== "FAILED_TO_CREATE_USER") throw error;
    return { result: { status: "sent" }, settled: Promise.resolve() };
  }
  const code = await issueCode(deps, "email-verification", email);
  const state = known?.status === "active" ? "active" : known?.status === "pending" ? "waiting" : "closed";
  const settled = mailQuietly(
    deps,
    known
      ? {
          to: email,
          subject: MAIL_SUBJECT_REGISTERED_ALREADY,
          text: registeredAlreadyText(state, deps.appUrl),
        }
      : {
          to: email,
          subject: MAIL_SUBJECT_REGISTER_CODE,
          text: registerCodeText(code, CODE_TTL_MS / MINUTE_MS),
        },
  );
  return { result: { status: "sent" }, settled };
}

export type ConfirmResult =
  { ok: true; state: "waiting" } | { ok: true; state: "joined"; token: string } | VerifyFailure;

/**
 * Step two: the code proves the address. The password has to match as well, so the code confirms the account made in
 * this browser and never one that somebody else started with the same address. A person with an open invite is let in
 * at once; everyone else waits.
 */
export async function confirmRegistration(
  deps: AuthDeps,
  input: { email: string; password: string; code: string; ip?: string | null; userAgent?: string | null },
): Promise<Outcome<ConfirmResult>> {
  const email = normalizeEmail(input.email);
  const code = normalizeCode(input.code);
  const ip = input.ip ?? null;
  const refuse = (message: string) => ({
    result: { ok: false, reason: "invalid", message } as const,
    settled: Promise.resolve(),
  });
  if (!isEmail(email)) return refuse(signInMessages.invalidEmail);
  if (!isCode(code)) return refuse(signInMessages.invalidCode);
  const locked = await refusedWhileLocked(deps, email, ip);
  if (locked) return { result: locked, settled: Promise.resolve() };

  const found = await memberByEmail(deps, email);
  const mine = found?.status === "pending" && !found.emailVerified ? found : null;
  const checked = await checkEnteredCode(deps, "email-verification", { email, code, ip, member: found });
  if (!checked.result.ok) return { result: checked.result, settled: checked.settled };
  if (!mine || !(await passwordMatches(deps, mine.id, input.password))) {
    return recordFailure(deps, { email, ip, member: found, reason: "wrong", message: signInMessages.wrong });
  }

  const now = clock(deps);
  const joined = await deps.db.transaction(async (tx) => {
    // By id: a registration that replaced this one since the password was checked is not confirmed with it.
    const [confirmed] = await tx
      .update(members)
      .set({ emailVerified: true, updatedAt: now })
      .where(and(eq(members.id, mine.id), unconfirmed))
      .returning({ id: members.id });
    if (!confirmed) return "gone" as const;
    const [invite] = await tx
      .select({ id: invites.id })
      .from(invites)
      .where(and(eq(invites.email, email), eq(invites.status, "pending"), gt(invites.expiresAt, now)));
    await record(tx, {
      action: "register.confirmed",
      memberId: mine.id,
      actorEmail: email,
      actorName: mine.name,
      targetType: "member",
      targetId: mine.id,
      ip,
      details: { invited: Boolean(invite) },
    });
    return invite ? applyInvite(tx, invite, now, ip) : null;
  });
  if (joined === "gone") return refuse(signInMessages.void);
  if (joined) {
    const { token, session } = await createSession(deps, {
      memberId: joined.memberId,
      ip,
      userAgent: input.userAgent,
    });
    await recordSignIn(deps, { ...joined, email, sessionId: session.id, ip, via: "invite" });
    return { result: { ok: true, state: "joined", token }, settled: Promise.resolve() };
  }
  return { result: { ok: true, state: "waiting" }, settled: tellApprovers(deps, email) };
}

/** Everyone who may let people in gets a notice in the Studio and an email. */
async function tellApprovers(deps: AuthDeps, email: string): Promise<void> {
  const people = await deps.db
    .select({ id: members.id, email: members.email, permissions: roles.permissions })
    .from(members)
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(eq(members.status, "active"));
  const approvers = people.filter((p) => p.permissions.includes("workspace.members"));
  await Promise.all(
    approvers.map(async (person) => {
      await notify(deps.db, {
        memberId: person.id,
        kind: "member.waiting",
        message: `${email} is waiting to join the Studio`,
        link: "/team",
      }).catch(() => undefined);
      await mailQuietly(deps, {
        to: person.email,
        subject: MAIL_SUBJECT_ASKS_TO_JOIN,
        text: asksToJoinText(email, deps.appUrl),
      });
    }),
  );
}
