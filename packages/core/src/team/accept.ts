import { eq } from "drizzle-orm";
import { record } from "../activity/record";
import { issueCode, takeCode } from "../auth/codes";
import { clock, type AuthDeps } from "../auth/deps";
import { codeMailText, MAIL_SUBJECT_CODE, signInMessages } from "../auth/messages";
import { removePassword } from "../auth/passwords";
import { CODE_TTL_MS, MINUTE_MS } from "../auth/policy";
import { createSession } from "../auth/sessions";
import { isCode, mailQuietly, normalizeCode, recordSignIn, reserveCodeRequest } from "../auth/signin";
import type { Db } from "../db/client";
import { invites, members } from "../db/schema";
import { markOwnerLeft } from "../docs/left";
import { hashInviteToken } from "./invites";
import { TEAM_MESSAGES } from "./messages";

export type InviteCodeRequest =
  | { status: "sent" }
  | { status: "invalid" | "expired"; message: string }
  | { status: "limited"; minutesToWait: number; message: string };

export type InviteJoinFailure = {
  ok: false;
  reason: "invalid" | "expired" | "bad_code" | "wrong" | "code_expired" | "void";
  message: string;
};
export type InviteJoinResult = { ok: true; token: string; memberId: string } | InviteJoinFailure;

type Invite = typeof invites.$inferSelect;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function findInvite(deps: AuthDeps, token: string) {
  if (!token || token.length > 200) return null;
  const [row] = await deps.db
    .select()
    .from(invites)
    .where(eq(invites.tokenHash, hashInviteToken(deps.secret, token)));
  return row ?? null;
}

/**
 * Step one of accepting: the page asks for a code. It goes only to the address the invite was made for
 * and works only for a pending, unexpired invite.
 */
export async function requestInviteCode(
  deps: AuthDeps,
  input: { token: string; ip?: string | null },
): Promise<InviteCodeRequest> {
  const invite = await findInvite(deps, input.token);
  if (!invite || invite.status !== "pending") {
    return { status: "invalid", message: TEAM_MESSAGES.inviteInvalid };
  }
  if (invite.expiresAt.getTime() <= clock(deps).getTime()) {
    return { status: "expired", message: TEAM_MESSAGES.inviteExpired };
  }
  const { email } = invite;
  const wait = await reserveCodeRequest(deps, {
    email,
    ip: input.ip ?? null,
    memberId: null,
    action: "invite.code_requested",
  });
  if (wait !== null) {
    return { status: "limited", minutesToWait: wait, message: TEAM_MESSAGES.codeLimit(wait) };
  }
  const code = await issueCode(deps, "email-verification", email);
  await mailQuietly(deps, {
    to: email,
    subject: MAIL_SUBJECT_CODE,
    text: codeMailText(code, CODE_TTL_MS / MINUTE_MS),
  });
  return { status: "sent" };
}

/**
 * Uses an invite up for the owner of its address and gives them its role and apps. Call it only once that address is
 * proven. Someone removed earlier, or waiting for approval, keeps their row, so their content keeps its author.
 * Null when the invite was used or revoked meanwhile.
 */
export async function applyInvite(
  tx: Tx,
  invite: Pick<Invite, "id">,
  now: Date,
  ip: string | null,
): Promise<{ memberId: string; name: string } | null> {
  const [fresh] = await tx.select().from(invites).where(eq(invites.id, invite.id)).for("update");
  if (!fresh || fresh.status !== "pending") return null;
  await tx.update(invites).set({ status: "accepted", acceptedAt: now }).where(eq(invites.id, fresh.id));

  const { email, roleId, appScope } = fresh;
  const access = { status: "active" as const, roleId, appScope, emailVerified: true, updatedAt: now };
  const [existing] = await tx.select().from(members).where(eq(members.email, email)).for("update");
  let memberId = existing?.id;
  let name = existing?.name ?? "";
  if (!existing) {
    const [created] = await tx
      .insert(members)
      .values({ email, ...access, createdAt: now })
      .returning({ id: members.id });
    memberId = created!.id;
  } else if (existing.status === "removed" || existing.status === "pending") {
    // Anyone can register an address that is not theirs. What was typed before it was proven is not this person's.
    if (existing.status === "pending" && !existing.emailVerified) {
      await removePassword(tx, existing.id);
      name = "";
    }
    await tx
      .update(members)
      .set({ ...access, name })
      .where(eq(members.id, existing.id));
    await markOwnerLeft(tx, existing.id, null);
  }
  await record(tx, {
    action: "invite.accepted",
    memberId: memberId!,
    actorEmail: email,
    actorName: name || null,
    targetType: "invite",
    targetId: fresh.id,
    targetLabel: email,
    ip,
    details: { apps: appScope ?? "all", rejoined: existing?.status === "removed" },
  });
  return { memberId: memberId!, name };
}

/**
 * Step two: the emailed code joins the person to the team with the invited role and apps and signs them in.
 * The invite is marked used in the same transaction as the member is created, so a link opens one door once.
 */
export async function completeInvite(
  deps: AuthDeps,
  input: { token: string; code: string; ip?: string | null; userAgent?: string | null },
): Promise<InviteJoinResult> {
  const code = normalizeCode(input.code);
  const ip = input.ip ?? null;
  const gone: InviteJoinFailure = { ok: false, reason: "invalid", message: TEAM_MESSAGES.inviteInvalid };
  const invite = await findInvite(deps, input.token);
  if (!invite || invite.status !== "pending") return gone;
  const now = clock(deps);
  if (invite.expiresAt.getTime() <= now.getTime()) {
    return { ok: false, reason: "expired", message: TEAM_MESSAGES.inviteExpired };
  }
  if (!isCode(code)) return { ok: false, reason: "bad_code", message: signInMessages.invalidCode };

  const { email } = invite;
  const taken = await takeCode(deps, "email-verification", email, code);
  if (!taken.ok) {
    if (taken.reason === "wrong") {
      await record(deps.db, {
        action: "invite.code_failed",
        actorEmail: email,
        targetType: "invite",
        targetId: invite.id,
        targetLabel: email,
        ip,
        details: {
          reason: taken.message === signInMessages.wrong ? "wrong code" : "cancelled after too many tries",
        },
      });
    }
    return {
      ok: false,
      reason: taken.reason === "expired" ? "code_expired" : taken.reason,
      message: taken.message,
    };
  }
  const joined = await deps.db.transaction((tx) => applyInvite(tx, invite, now, ip));
  if (!joined) return gone;
  const { token, session } = await createSession(deps, {
    memberId: joined.memberId,
    ip,
    userAgent: input.userAgent,
  });
  await recordSignIn(deps, { ...joined, email, sessionId: session.id, ip, via: "invite" });
  return { ok: true, token, memberId: joined.memberId };
}
