import type { AiErrorKind } from "@studio/core/ai/provider";
import { NETWORK_NAMES, type NetworkId } from "../media-limits";

/** What people read about Autopilot. A reason stands on the idea for everybody, so it never says "your key". */
export const AUTOPILOT_MESSAGES = {
  forbidden: "Your role does not allow this.",
  appNotFound: "That app does not exist, or you do not work on it.",
  directForbidden: "Your role cannot publish without approval, so Autopilot cannot do it for you either.",
  otherAccounts: "Autopilot posts here to accounts you do not work on. Ask someone who does to change it.",
  accountsNeeded: "Choose at least one account to post to.",
  accountGone: "One of the chosen accounts is not available to you. Pick from the list again.",
  needsMedia: (network: NetworkId) =>
    `${NETWORK_NAMES[network]} takes no post without a picture or video, so Autopilot cannot post there.`,
  leadDays: "Choose between 1 and 14 days.",
  skillNotFound: "That writing skill does not fit. Choose another one.",
  noKey: (provider: string) =>
    `There is no key for ${provider} that you can use. It is connected on the Settings page, by you or for the team.`,
  noModel: (provider: string) =>
    `No model has been chosen for ${provider} yet. The person who connected it chooses one in the writing help.`,
  notFound: "Autopilot is not set up here.",

  memberGone: "The member who set up Autopilot cannot sign in any more. Save the Autopilot settings again.",
  memberMayNot: "The member who set up Autopilot may no longer write social posts with AI for this app.",
  accountsGone:
    "The accounts chosen for Autopilot are no longer there. Choose others in the Autopilot settings.",
  reconnect: (names: string) => `${names} must be reconnected first.`,
  keyGone: (provider: string) =>
    `There is no usable key for ${provider}. Connect it again on the Settings page, or choose another provider in the Autopilot settings.`,
  modelGone: (provider: string) =>
    `No model is chosen for ${provider}. The person who connected it chooses one in the writing help.`,
  noTime:
    "No posting time is left in the period it is planned for. Plan it for another day, or write the post yourself.",
  doesNotFit: (problems: string) => `The text the AI wrote does not fit: ${problems}`,
  stopped: "The Studio stopped while it was writing.",
  unexpected: "Something went wrong in the Studio while it was writing.",
  draftKept: (reason: string) => `${reason} The text is saved as a draft.`,

  waiting: (idea: string, when: string) =>
    `Autopilot wrote a post for "${idea}". Approve it before ${when}, or it does not go out.`,
  queued: (idea: string, when: string) =>
    `Autopilot wrote a post for "${idea}". It goes out ${when} unless you stop it.`,
  failed: (idea: string, reason: string) => `Autopilot wrote no post for "${idea}". ${reason}`,
} as const;

export const AUTOPILOT_AI_REASONS: Record<AiErrorKind, (provider: string) => string> = {
  invalid_key: (p) =>
    `${p} did not accept the key. The person who connected it has to check it on the Settings page.`,
  no_credit: (p) => `The ${p} account has no credit left or has reached its spending limit.`,
  not_allowed: (p) => `${p} does not allow this for the key.`,
  rate_limited: (p) => `${p} says too many requests were made.`,
  timeout: (p) => `${p} did not answer in time.`,
  unreachable: (p) => `${p} could not be reached.`,
  model_unavailable: (p) => `The model chosen for ${p} is not available for the key.`,
  rejected: (p) => `${p} refused the request. Change the idea or the writing skill.`,
  cut_off: (p) => `${p} stopped before the text was complete.`,
  empty: (p) => `${p} sent back no text.`,
};
