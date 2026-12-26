/** Words on the invite page. Server messages (expired, wrong code) come from the API unchanged. */
export const inviteText = {
  title: "Join Pressizo",
  invalidTitle: "This invite can't be used",
  expiredTitle: "This invite has expired",
  invalidBody: "This invite is no longer valid. Ask the person who invited you for a new one.",
  expiredBody: "This invite has expired. Ask the person who invited you for a new one.",
  toSignIn: "Go to sign-in",
  signInNote: "Already on the team? Sign in with your email address instead.",
  intro: (role: string, apps: string) => `You are invited as ${role} for ${apps}.`,
  allApps: "all apps",
  sendIntro: (email: string) => `We will email a 6-digit code to ${email}. Entering it finishes joining.`,
  send: "Email me a code",
  sending: "Sending the code",
  codeIntro: (email: string) =>
    `A 6-digit code is on its way to ${email}. It works once and expires in 10 minutes.`,
  codeLabel: "6-digit code",
  codeHelp: "You can paste it. Spaces are ignored.",
  join: "Join the team",
  joining: "Checking the code",
  resend: "Send a new code",
  resendIn: (seconds: number) => `Send a new code in ${seconds} s`,
  resent: "A new code was requested. The earlier code no longer works.",
  networkError: "The Studio could not be reached. Check your connection and try again.",
  serverError:
    "The Studio could not finish your invitation. Try again in a moment, or ask the person who invited you for a new one.",
} as const;
