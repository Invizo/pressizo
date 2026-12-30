/** Words shown to people on the sign-in screens. Specific, with the next step. No em dashes. */
export const signInMessages = {
  invalidEmail: "Enter a valid email address, such as you@example.com.",
  invalidCode: "Enter the 6-digit code from the email.",
  wrong: "That code is not right. Check the email and try again.",
  expired: "This code has expired. Request a new one.",
  void: "That code no longer works. Request a new one.",
  voidedByWrongEntries:
    "That code is not right and has been cancelled after too many tries. Request a new one.",
  requestLimit: (minutes: number) =>
    `Too many codes were requested. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
  locked: (minutes: number) =>
    `Too many wrong tries. Sign-in is paused. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
  wrongPassword: "That email address or password is not right.",
  waiting: "Your account is waiting for approval. You get an email as soon as someone lets you in.",
  noAccess: "This account has no access to the Studio at the moment. Ask an Owner of your team.",
  passwordShort: (min: number) => `Use at least ${min} characters.`,
  passwordLong: (max: number) => `Use at most ${max} characters.`,
  nameNeeded: "Enter your name, up to 80 characters on one line.",
  unavailable: "The code could not be checked right now. Try again in a moment.",
} as const;

export const MAIL_SUBJECT_CODE = "Your Pressizo sign-in code";

export function codeMailText(code: string, ttlMinutes: number): string {
  return [
    `Your Pressizo sign-in code is ${code}.`,
    "",
    `It works once and expires in ${ttlMinutes} minutes. Requesting a new code cancels this one.`,
    "If you did not ask to sign in, you can ignore this email. Nobody can sign in without the code.",
    "",
  ].join("\n");
}

export const MAIL_SUBJECT_LOCKOUT = "Someone tried to sign in to Pressizo as you";

export function lockoutMailText(minutes: number): string {
  return [
    "There were 10 wrong sign-in codes or passwords for this address within an hour.",
    `Sign-in for this address is paused for ${minutes} minutes.`,
    "If this was you, wait and try again. If it was not you, nobody got in. Change your Studio password if you use the same one anywhere else.",
    "",
  ].join("\n");
}

export const MAIL_SUBJECT_REGISTER_CODE = "Confirm your address for Pressizo";

export function registerCodeText(code: string, ttlMinutes: number): string {
  return [
    `Your code to confirm this address for Pressizo is ${code}.`,
    "",
    `It works once and expires in ${ttlMinutes} minutes. Enter it on the page where you created your account.`,
    "After that, someone on the team decides about your access.",
    "If you did not ask for an account, you can ignore this email. Nothing happens without the code.",
    "",
  ].join("\n");
}

export const MAIL_SUBJECT_REGISTERED_ALREADY = "You already have a Pressizo account";

/** Someone registered with an address the Studio knows. Only its inbox learns that; the page says the same as ever. */
export function registeredAlreadyText(state: "active" | "waiting" | "closed", appUrl: string): string {
  const next = {
    active: `You can sign in at ${appUrl}/sign-in. If you do not know your password, ask for a code there.`,
    waiting:
      "Your account is waiting for approval. You get an email as soon as someone on the team lets you in.",
    closed: "This account has no access at the moment. Ask an Owner of the team to let you back in.",
  }[state];
  return [
    "Someone tried to create a Pressizo account with this address, and there already is one.",
    "",
    next,
    "If it was not you, you can ignore this email. Nothing was changed.",
    "",
  ].join("\n");
}

export const MAIL_SUBJECT_WAITING = "Your Pressizo account is waiting for approval";

export function waitingText(): string {
  return [
    "Someone asked for a sign-in code for this address.",
    "",
    "Your account is confirmed and waiting for approval. You get an email as soon as someone on the team lets you in.",
    "",
  ].join("\n");
}

export const MAIL_SUBJECT_UNCONFIRMED = "Finish creating your Pressizo account";

export function unconfirmedText(appUrl: string): string {
  return [
    "Someone started to create a Pressizo account with this address, but the address was never confirmed.",
    "",
    `If this was you, start again at ${appUrl}/register and enter the code from the email you get.`,
    "If it was not you, you can ignore this email.",
    "",
  ].join("\n");
}

export const MAIL_SUBJECT_ASKS_TO_JOIN = "Someone is waiting to join Pressizo";

/** Only the address, which is proven. The name is whatever a stranger typed, so it stays out of the email. */
export function asksToJoinText(email: string, appUrl: string): string {
  return [
    `${email} created an account and confirmed the address. They see nothing until you let them in.`,
    "",
    `Open the Team page to pick their role and apps, or to decline: ${appUrl}/team`,
    "",
  ].join("\n");
}

export const MAIL_SUBJECT_APPROVED = "You can now use Pressizo";

export function approvedText(roleName: string, appUrl: string): string {
  return [
    `Your account was approved. Your role is ${roleName}.`,
    "",
    `Sign in at ${appUrl}/sign-in`,
    "",
  ].join("\n");
}

export const MAIL_SUBJECT_RESET_CODE = "Your code to set a new Pressizo password";

export function resetCodeText(code: string, ttlMinutes: number): string {
  return [
    `Your code to set a new Pressizo password is ${code}.`,
    "",
    `It works once and expires in ${ttlMinutes} minutes. It cannot be used to sign in.`,
    "If you did not ask for this, you can ignore this email. Your password stays as it is.",
    "",
  ].join("\n");
}

export const MAIL_SUBJECT_PASSWORD_CHANGED = "Your Pressizo password was changed";

export function passwordChangedText(): string {
  return [
    "The password of your Pressizo account was just set or changed. Your other browsers were signed out.",
    "",
    "If you did not do this, tell an Owner of your Studio at once.",
    "",
  ].join("\n");
}

export const profileMessages = {
  passwordWrong: "That is not your present password.",
  pictureType: "Use a JPG, PNG or WebP picture.",
  pictureSize: "Use a picture of up to 5 MB.",
  pictureBroken: "That picture could not be read. Try another one.",
  name: "Use up to 80 characters on one line.",
  bio: "Use up to 400 characters of plain text.",
  bioAddress: "Leave the email address out. The bio is shown on public pages.",
  sameEmail: "That is already your address.",
  codeGone: "That code no longer works. Request a new one.",
  tooMany: (minutes: number) =>
    `Too many tries. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
} as const;

export const MAIL_SUBJECT_EMAIL_CODE = "Your code to change your Pressizo email address";

export function emailChangeCodeText(code: string, ttlMinutes: number): string {
  return [
    `Your code to use this address in Pressizo is ${code}.`,
    "",
    `Enter it on the Settings page. It works once and expires in ${ttlMinutes} minutes. It cannot be used to sign in.`,
    "If you did not ask for this, you can ignore this email. Nothing changes without the code.",
    "",
  ].join("\n");
}

export const MAIL_SUBJECT_EMAIL_CHANGED = "Your Pressizo email address was changed";

export function emailChangedText(newEmail: string): string {
  return [
    `The address you sign in to Pressizo with is now ${newEmail}. This address no longer works there.`,
    "",
    "If you did not make this change, tell an Owner of your Studio at once.",
    "",
  ].join("\n");
}
