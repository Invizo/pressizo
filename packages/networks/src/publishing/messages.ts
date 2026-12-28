/** Words shown by the composer routes and the publisher. Short, say what happened and what to do next. */
export const PUBLISH_MESSAGES = {
  notFound: "That post does not exist, or it belongs to apps you do not work on.",
  noAccounts: "Choose at least one account to post to.",
  accountGone: "One of the chosen accounts is not available to you. Pick from the list again.",
  accountNeedsReconnect: (name: string) =>
    `${name} needs to be reconnected before it can be posted to. Ask someone who manages accounts to reconnect it.`,
  changedElsewhere:
    "This draft was changed in another window or by somebody else, so nothing was overwritten.",
  noLongerDraft: "This post is no draft any more: it was scheduled or sent in the meantime.",
  badBody: "The Studio could not read the post, so nothing was saved. Shorten it, or try again.",
  badLink: "The link must be a web address starting with http:// or https://.",
  mediaGone: "One of the chosen files was deleted or is not in your apps. Choose the media again.",
  notDraft: "This post is already queued or sent, so it cannot be edited here.",
  notDraftToDelete: "Only drafts can be deleted. This post is already queued or sent.",
  alreadyQueued: "This post is already queued.",
  pastTime: "Pick a time in the future, or use Publish now.",
  noFreeSlot: "No posting time is free in the next 90 days. Pick a time yourself.",
  badTime: "That is not a time that exists in the workspace time zone. Pick another.",
  problems: "Fix the problems listed under each network first.",
  nothingToRetry: "No account of this post has failed, so there is nothing to retry.",
  accountDisconnected: "This account was disconnected, so the post was not sent.",
  retryBackoff: (minutes: number) => `Will try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
  cannotApprove: "Your role cannot approve or send back posts.",
  notWaiting: "This post is not waiting for approval any more. Reload the queue.",
  needsNewTime: "The time for this post has passed or was never set. Choose a new time, then approve it.",
  noteNeeded: "Write a short note so the author knows what to change.",
  approvalNeeded: (author: string, text: string) => `${author} sent a post for approval: ${snippet(text)}`,
  approvalMailSubject: (author: string) => `${author} sent a post for your approval`,
  approvalMailBody: (
    author: string,
    accounts: { network: string; name: string }[],
    when: string | null,
    text: string,
    firstComment: string | null,
    link: string,
  ) =>
    `${author} sent a post for approval.\n\nAccounts: ${accountList(accounts)}\n${when ? `Planned for: ${when}` : "No time was chosen. You choose it when you approve the post."}\n\nThe post:\n${text.slice(0, 500)}${firstComment ? `\n\nFirst comment:\n${firstComment.slice(0, 500)}` : ""}\n\nNothing is published until someone approves it. Approve it or send it back in the queue:\n${link}\n`,
  approvedNotice: (text: string) => `Your post was approved and is in the queue: ${snippet(text)}`,
  sentBackNotice: (text: string, note: string) =>
    `Your post was sent back: ${snippet(text)}. Note: ${note}`.slice(0, 480),
  duplicateReason: "the network rejected this as a duplicate. Change the text, then send it again.",
  publishedNotice: (accounts: { network: string; name: string }[], text: string) =>
    `Published to ${accountList(accounts)}: ${snippet(text)}`,
  failedNotice: (network: string, account: string, reason: string) =>
    `Could not post to ${network} (${account}): ${reason}`,
  failedMailSubject: (network: string, account: string) =>
    `A post could not be published to ${network} (${account})`,
  failedMailBody: (network: string, account: string, text: string, reason: string, link: string) =>
    `A post could not be published to ${network} (${account}).\n\nReason: ${reason}\n\nThe post:\n${text.slice(0, 500)}\n\nThe post is kept in the Studio. Open it to fix the problem and send it again:\n${link}\n`,
  noCommentToRetry: "No first comment or thread of this post has failed, so there is nothing to retry.",
  commentFailedNotice: (network: string, account: string, reason: string) =>
    `Your post is on ${network} (${account}), but its first comment is not: ${reason}`,
  threadFailedNotice: (network: string, account: string, sent: number, total: number, reason: string) =>
    `The thread on ${network} (${account}) stopped after part ${sent} of ${total}: ${reason}`,
  threadUnknown: (network: string, part: number) =>
    `${network} did not confirm part ${part} of the thread, so it may be there already. Look at the post before you try again.`,
  threadTooLate:
    "The rest of the thread could not be sent within 6 hours after the post. Try again if you still want it.",
  threadNeedsReconnect: "The rest of the thread waits until this account is reconnected.",
  commentNeedsReconnect: "The first comment waits until this account is reconnected.",
  commentDisconnected: "This account was disconnected, so the first comment was not added.",
  commentTooLate:
    "The first comment could not be added within 6 hours after the post. Try again if you still want it.",
  commentUnknown: (network: string) =>
    `${network} did not confirm the comment, so it may be there already. Look at the post before you try again.`,
  commentPermission:
    "If the account was connected before first comments were switched on, reconnect it so the Studio gets the permission to comment.",
  missedReason:
    "Missed: the Studio was not publishing for more than 6 hours after this time. Choose a new time.",
  missedNotice: (network: string, account: string, late: string) =>
    `A post for ${network} (${account}) was not published: it was ${late} when publishing started again. Choose a new time in the queue.`,
  cannotChangeQueue: "Your role cannot change this post's place in the queue.",
  beingSent: "This post is being sent right now. Wait for the result, then try again.",
  beingSentToDrafts:
    "This post is being sent right now, so it cannot go back to drafts. Wait for the result.",
  notMovable:
    "Only a scheduled post, or one waiting for approval, can be moved on the calendar. A published post stays where it is.",
  notReschedulable: "Only posts that are waiting, queued or missed can be changed here.",
  needsApprovalFirst: "This post is waiting for approval. Approve it first, then it can be sent.",
  timeNeeded: "Choose a time, or use the next free slot.",
  changedMeanwhile: "This post changed while you were looking at it. Reload the queue and try again.",
  shareDays: "Choose 7, 30 or 90 days.",
  notShared: "There is no open page for this post.",
  shareGone: "This page does not work any more. Ask the person who sent you the link for a new one.",
  shareName: "Write your name, so they know who answered.",
  shareNote: "Write what should change.",
  shareFull: "This page has taken as many answers as it can. Write to the person who sent you the link.",
  clientAnswered: (name: string, good: boolean, text: string, note: string | null) =>
    good
      ? `${name} says the post looks good: ${snippet(text)}${note ? `. They wrote: ${note}` : ""}`
      : `${name} asks for a change to the post ${snippet(text)}. They wrote: ${note ?? ""}`,
  backToDraftsNotice: (text: string, who: string) =>
    `${who} moved your post back to drafts: ${snippet(text)}`,
} as const;

const accountList = (accounts: { network: string; name: string }[]) =>
  accounts.map((a) => `${a.network} (${a.name})`).join(", ");

const snippet = (text: string) => {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length > 60 ? `${t.slice(0, 57)}...` : t || "(no text)";
};
