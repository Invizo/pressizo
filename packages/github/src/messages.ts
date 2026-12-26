import { ownerActionsPointer } from "@studio/core/owner-actions";

/** Texts for the GitHub connection. Plain words: what happened, and what to do next. */
export const GITHUB_MESSAGES = {
  notConfigured: `The GitHub App is not set up yet. An Owner can create it on the Integrations page with Create the Studio's App, or the person who runs the Studio can set the GITHUB_APP_* variables on the server. ${ownerActionsPointer("github")}`,
  badInstallation: "That installation number is not valid. Start the install again from this page.",
  installationUnknown:
    "GitHub does not recognise that installation, or the App has been removed from it. Install the App again.",
  notApproved:
    "An Owner has not approved this GitHub account in the Studio. Approve it on the Integrations page first.",
  suspended: (account: string) =>
    `The App is suspended for ${account} on GitHub. Unsuspend it in that account's GitHub settings, then try again.`,
  accountChanged: (account: string) =>
    `This account is now called ${account} on GitHub. Check that it is the one you mean, then approve it again.`,
  installationInUse: (repo: string) =>
    `The Studio is connected to ${repo} through this account. Disconnect the repository first.`,
  repoNotInInstallation:
    "That repository is not part of this installation. Add it to the App on GitHub, then try again.",
  branchMissing: (branch: string) => `The branch "${branch}" does not exist in that repository.`,
  alreadyConnected: (repo: string) =>
    `The Studio is connected to ${repo}. Disconnect it first, then connect another repository.`,
  keptInStudio:
    "Posts are kept in this Studio. Choose GitHub under Where to store post data on the Integrations page first.",
  notConnected: "No repository is connected. Connect one on the Integrations page.",
  disconnectedReason:
    "GitHub is disconnected: the App was uninstalled or lost access to the repository. Saving posts is turned off until an Owner connects again.",
  suspendedReason: (account: string) =>
    `GitHub is disconnected: the App is suspended for ${account} on GitHub. Saving posts is turned off until it is unsuspended there.`,
  savingBlocked: {
    none: "Saving is turned off because no repository is connected. Connect one on the Integrations page.",
    disconnected:
      "Saving is turned off because GitHub is disconnected. An Owner can connect again on the Integrations page.",
    error:
      "Saving is turned off because the last check of the repository failed. Open the Integrations page.",
  },
  conflict:
    "Someone changed this file on GitHub after you opened it. Nothing was overwritten and your text is kept. Compare both versions and choose.",
  saveBusy: "GitHub keeps changing while saving. Your text is kept. Try saving again in a moment.",
  saveGithubGone:
    "The Studio cannot reach the repository any more. Your text is kept. An Owner can check the connection on the Integrations page.",
  githubFailed: "GitHub did not answer as expected. Try again in a minute.",
  stateInvalid: "The GitHub install link has expired or belongs to someone else. Start the install again.",
  mailSubject: "GitHub is disconnected from Pressizo",
  mailBody: (repo: string, reason: string, url: string) =>
    `The Studio lost its connection to ${repo}.\n\n${reason}\n\nSaving posts is turned off until it is connected again. An Owner can do that here:\n${url}\n`,
} as const;
