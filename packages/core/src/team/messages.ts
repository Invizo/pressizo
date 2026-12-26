/** Words for membership refusals and invite pages (specs/team-membership). Tests pin them word for word. */
export const TEAM_MESSAGES = {
  alreadyMember: "That person is already on the team",
  alreadyWaiting:
    "That person already registered and is waiting for approval. Let them in from the list on this page.",
  notWaiting: "That person is no longer waiting for approval",
  invalidEmail: "Enter a valid email address, such as you@example.com.",
  roleNotFound: "Pick a role from the list.",
  scopeInvalid: "App names can only use lowercase letters, numbers and hyphens.",
  scopeAboveOwn: "You can't give access to apps outside your own",
  ownerAllApps: "An Owner always works on every app. Leave the apps unchecked.",
  inviteNotFound: "That invite was not found",
  inviteNotPending: "That invite has already been used or revoked",
  inviteInvalid: "This invite is no longer valid. Ask the person who invited you for a new one.",
  inviteExpired: "This invite has expired. Ask the person who invited you for a new one.",
  memberNotFound: "That person was not found",
  alreadySuspended: "That person is already suspended",
  notSuspended: "That person is not suspended",
  alreadyRemoved: "That person has already been removed",
  codeLimit: (minutes: number) =>
    `Too many codes were requested. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
} as const;

export const MAIL_SUBJECT_INVITE = "You're invited to Pressizo";

export function inviteMailText(input: {
  link: string;
  roleName: string;
  appNames: readonly string[] | null;
  invitedBy: string;
  days: number;
}): string {
  const where = input.appNames && input.appNames.length > 0 ? input.appNames.join(", ") : "all apps";
  return [
    `${input.invitedBy} invited you to Pressizo as ${input.roleName} (${where}).`,
    "",
    "Open this link to join. It works once and expires in " + input.days + " days:",
    input.link,
    "",
    "You will get a 6-digit code at this address to finish signing in.",
    "If you did not expect this invite, you can ignore this email.",
    "",
  ].join("\n");
}
