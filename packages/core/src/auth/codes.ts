import { desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { verifications } from "../db/schema";
import { authErrorCode, authFor } from "./better-auth";
import { clock, type AuthDeps } from "./deps";
import { signInMessages } from "./messages";
import { CODE_TTL_MS, MAX_WRONG_ENTRIES_PER_CODE } from "./policy";

/** What an emailed code is for. A code for one never works for another. */
export type CodePurpose = "sign-in" | "email-verification" | "forget-password";
const PURPOSES: readonly CodePurpose[] = ["sign-in", "email-verification", "forget-password"];

/** Better Auth's own name for a code. `passwords.int.test.ts` fails if a new version changes it. */
const identifierOf = (purpose: CodePurpose, email: string) => `${purpose}-otp-${email}`;

export type CodeFailure = { ok: false; reason: "void" | "expired" | "wrong"; message: string };

/**
 * Makes a code for an address and cancels the one before it. It says nothing about whether the address belongs to
 * anyone: the caller decides whether the code is mailed.
 */
export async function issueCode(deps: AuthDeps, purpose: CodePurpose, email: string): Promise<string> {
  const code = await authFor(deps).api.createVerificationOTP({ body: { email, type: purpose } });
  // Better Auth dates a code by the system clock. With a replaced clock its age has to follow that one.
  if (deps.now) {
    await deps.db
      .update(verifications)
      .set({ createdAt: clock(deps) })
      .where(eq(verifications.identifier, identifierOf(purpose, email)));
  }
  return code;
}

/** Checks a code and uses it up. Of two entries at the same moment only one succeeds. */
export async function takeCode(
  deps: AuthDeps,
  purpose: CodePurpose,
  email: string,
  code: string,
): Promise<{ ok: true } | CodeFailure> {
  const gone: CodeFailure = { ok: false, reason: "void", message: signInMessages.void };
  const expired: CodeFailure = { ok: false, reason: "expired", message: signInMessages.expired };
  const identifier = identifierOf(purpose, email);
  const [open] = await deps.db
    .select()
    .from(verifications)
    .where(eq(verifications.identifier, identifier))
    .orderBy(desc(verifications.createdAt))
    .limit(1);
  if (!open) return gone;
  if (open.createdAt.getTime() + CODE_TTL_MS <= clock(deps).getTime()) return expired;

  const auth = authFor(deps);
  try {
    await auth.api.checkVerificationOTP({ body: { email, type: purpose, otp: code } });
  } catch (error) {
    const refused = authErrorCode(error);
    if (refused === "OTP_EXPIRED") return expired;
    if (refused === "TOO_MANY_ATTEMPTS") return gone;
    if (refused === "INVALID_OTP") {
      const wrongBefore = Number(open.value.split(":").at(-1)) || 0;
      const last = wrongBefore + 1 >= MAX_WRONG_ENTRIES_PER_CODE;
      return {
        ok: false,
        reason: "wrong",
        message: last ? signInMessages.voidedByWrongEntries : signInMessages.wrong,
      };
    }
    // The code is right and nobody has this address yet: an invited person who is about to join.
    if (refused !== "USER_NOT_FOUND") throw error;
  }
  const { internalAdapter } = await auth.$context;
  return (await internalAdapter.consumeVerificationValue(identifier)) ? { ok: true } : gone;
}

/** Cancels every open code for these addresses. */
export async function voidCodes(
  db: Pick<Db, "delete">,
  emails: readonly string[],
  purposes: readonly CodePurpose[] = PURPOSES,
): Promise<void> {
  const identifiers = emails.flatMap((email) => purposes.map((purpose) => identifierOf(purpose, email)));
  await db.delete(verifications).where(inArray(verifications.identifier, identifiers));
}
