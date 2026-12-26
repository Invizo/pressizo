/** Words on the pages for people who are not signed in. Server messages (wrong code, minutes to wait) come from the API unchanged. */
export const signInText = {
  title: "Sign in",
  emailLabel: "Email address",
  passwordLabel: "Password",
  showPassword: "Show",
  hidePassword: "Hide",
  passwordWord: "password",
  passwordNeeded: "Enter your password, or ask for a code.",
  passwordSubmit: "Sign in",
  passwordChecking: "Signing in",
  forgot: "Forgot your password?",
  orCode: "Or sign in without a password. We send a 6-digit code to your address.",
  emailSubmit: "Email me a code",
  emailSending: "Sending the code",
  noAccount: "No account yet?",
  toRegister: "Create one",
  codeIntro: (email: string) =>
    `If ${email} belongs to someone on the team, a 6-digit code is on its way. It works once and expires in 10 minutes.`,
  codeLabel: "6-digit code",
  codeHelp: "You can paste it. Spaces are ignored.",
  codeSubmit: "Sign in",
  codeChecking: "Checking the code",
  resend: "Send a new code",
  resendIn: (seconds: number) => `Send a new code in ${seconds} s`,
  resent: "A new code was requested. The earlier code no longer works.",
  changeEmail: "Use a different address",
  elsewhere: (here: string, studio: string) =>
    `You opened the Studio at ${here}, but it runs at ${studio} now. A sign-in works only there.`,
  elsewhereLink: (studio: string) => `Sign in at ${studio}`,
  networkError: "The Studio could not be reached. Check your connection and try again.",
  serverError:
    "The Studio could not finish this. Try again in a moment, and tell an Owner if it keeps failing.",
} as const;

export const registerText = {
  title: "Create your account",
  intro: "After you confirm your address, someone on the team picks your role and lets you in.",
  nameLabel: "Name",
  passwordHelp: "At least 12 characters. A few words in a row work well.",
  submit: "Create account",
  sending: "Creating the account",
  codeIntro: (email: string) =>
    `We sent an email to ${email}. If it has a 6-digit code, enter it here. The code works once and expires in 10 minutes.`,
  codeSubmit: "Confirm address",
  changeDetails: "Change your details",
  haveAccount: "Already have an account?",
  toSignIn: "Sign in",
  waitingTitle: "Your address is confirmed",
  waitingBody: (email: string) =>
    `Your account is waiting for approval. We email ${email} as soon as someone on the team lets you in. You can close this page.`,
} as const;

export const resetText = {
  title: "Set a new password",
  intro: "We send a 6-digit code to your address. With it you choose a new password.",
  codeIntro: (email: string) =>
    `If ${email} belongs to someone on the team, a 6-digit code is on its way. It works once and expires in 10 minutes.`,
  newPassword: "New password",
  submit: "Save password",
  saving: "Saving the password",
  signedOutNote: "Saving signs you out in every browser.",
  doneTitle: "Your password is set",
  doneBody: "You are signed out in every browser. Sign in with the new password.",
  backToSignIn: "Back to sign-in",
} as const;
