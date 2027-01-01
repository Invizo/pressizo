import { formatInZone, fromLocalInput } from "@studio/core/blog/time";
import { mediaInScope } from "@studio/core/media/service";
import { NETWORK_IDS, NETWORK_NAMES, type NetworkId } from "@studio/networks/media-limits";
import {
  approveSocialPost,
  scheduleSocialPost,
  sendBackSocialPost,
} from "@studio/networks/publishing/approval";
import { MAX_THREAD, type ComposeCheck, type Variants } from "@studio/networks/publishing/compose";
import { PUBLISH_MESSAGES } from "@studio/networks/publishing/messages";
import {
  checkSocialPost,
  deleteSocialDraft,
  duplicateSocialPost,
  listSocialPosts,
  loadVisiblePost,
  retryFailedDeliveries,
  saveSocialPost,
  type PostDetail,
} from "@studio/networks/publishing/posts";
import { publishNow, rescheduleSocialPost, toDrafts } from "@studio/networks/publishing/queue";
import { endShare } from "@studio/networks/publishing/share";
import type { Failure } from "@studio/networks/publishing/types";
import { followUps } from "@studio/networks/publishing/view";
import { nextFreeSlotFor } from "@studio/networks/schedule/slots";
import { z } from "zod";
import {
  createdKey,
  idField,
  iso,
  isoOrNull,
  operation,
  OperationError,
  requireZone,
  pageInput,
  pageOf,
  pageOutput,
  requireRevision,
  revisionField,
  revisionOf,
  time,
  unwrap,
  type Operation,
  type OperationContext,
} from "../operation";
import { appField, requireApp } from "./studio";

// Fields the social, plan and accounts operations share

export const networkField = z.enum(NETWORK_IDS).describe("The social network.");
const status = z.enum([
  "draft",
  "waiting_approval",
  "queued",
  "publishing",
  "published",
  "partly_failed",
  "failed",
  "missed",
]);
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const localTime = z
  .string()
  .regex(LOCAL, "Write the time as 2027-01-31T09:00, in the Studio's time zone.")
  .describe("Clock time in the Studio's time zone, for example 2027-01-31T09:00.");
const message = z.string().describe("What happened, in words for people.");
const revision = z.string().describe("Send this with the next change.");

/** A page of the Studio as a full address. */
export const studioUrl = (ctx: OperationContext, path: string): string =>
  new URL(path, ctx.studio.appUrl).href;

export const spoken = (ctx: OperationContext, at: Date): string =>
  `${formatInZone(at, ctx.studio.timeZone, "EEEE d MMMM yyyy, HH:mm")} (${ctx.studio.timeZone})`;

const postId = { id: idField("the social post") };
const postUrl = (ctx: OperationContext, id: string) => studioUrl(ctx, `/compose?post=${id}`);

const version = z
  .strictObject({
    text: z.string().max(70_000).optional().describe("The text for this network instead of the main text."),
    title: z.string().max(300).optional().describe("The video's title. Only YouTube uses it, and needs it."),
    privacy: z
      .enum(["public", "unlisted", "private"])
      .optional()
      .describe("Who can see the video. Only YouTube uses it."),
    leaveOut: z
      .array(z.uuid())
      .max(20)
      .optional()
      .describe("IDs of files of the post that this network does not get."),
    thread: z
      .array(z.string().max(70_000))
      .max(MAX_THREAD + 1)
      .optional()
      .describe(
        `Further posts of a thread, in order, each under the one before. At most ${MAX_THREAD}. Only X, Bluesky and Threads use it.`,
      ),
  })
  .describe("What differs on this network.");
const versionsField = z
  .strictObject(
    Object.fromEntries(NETWORK_IDS.map((n) => [n, version.optional()])) as Record<
      NetworkId,
      z.ZodOptional<typeof version>
    >,
  )
  .describe("Own versions per network. A network without one gets the main text.");

const textField = z
  .string()
  .max(70_000)
  .describe("The text. Each network has its own limit: check_social_post.");
const linkField = z
  .string()
  .max(2_000)
  .nullable()
  .describe("A web address to share with the post, or null for none.");
const firstCommentField = z
  .string()
  .max(10_000)
  .nullable()
  .describe(
    "A comment each account adds under its own post right after it is published, or null for none. Networks this Studio may not comment on get the post without it.",
  );
const shortLinksField = z
  .boolean()
  .describe(
    "Send the link, and addresses in the first comment, as short links of this Studio that count clicks.",
  );
const fileIds = z
  .array(z.uuid())
  .max(20)
  .describe("IDs of images or a video from Files, in the order they are shown.");
const accountIds = z
  .array(z.uuid())
  .max(50)
  .describe("IDs of the social accounts to post to, from list_social_accounts.");

const problems = z
  .array(
    z.object({
      network: networkField.nullable().describe("The network, or null when it concerns the whole post."),
      accounts: z.array(z.string()).describe("The chosen accounts on that network."),
      message: z.string().describe("The network's rule that is not met."),
    }),
  )
  .describe("What each network would refuse. Empty: it can be scheduled.");

const problemsOf = (check: ComposeCheck, accounts: readonly { network: NetworkId; name: string }[]) =>
  check.problems.map((p) => ({
    network: p.network,
    accounts: accounts.filter((a) => a.network === p.network).map((a) => a.name),
    message: p.message,
  }));

/** The post, or the Studio's 404 for one that does not exist or belongs to other apps. */
async function visible(ctx: OperationContext, id: string): Promise<PostDetail> {
  const detail = await loadVisiblePost(await ctx.studio.publishing(), ctx.session, id);
  if (!detail) throw new OperationError(404, "not_found", PUBLISH_MESSAGES.notFound);
  return detail;
}

/** How one account's copy of a post is doing, the same in the list and in one post. */
const accountResult = {
  id: z.uuid().describe("The account's ID."),
  network: networkField,
  name: z.string().describe("The account's name."),
  status: z
    .enum(["pending", "paused", "sending", "published", "failed", "missed"])
    .describe("How far this account's copy is."),
  url: z.string().nullable().describe("The published post on the network."),
  publishedAt: time.nullable().describe("When it went out, UTC."),
  error: z.string().nullable().describe("Why it is waiting or failed."),
};

const stateFields = {
  id: z.uuid().describe("The social post's ID."),
  status: status.describe("Where the post stands now."),
  scheduledAt: time.nullable().describe("When it is due, UTC. null: no time."),
  revision,
};
const stateOutput = z.object({ ...stateFields, message });

/** How the post stands after a change, read again so the revision is the new one. */
async function stateOf(ctx: OperationContext, id: string) {
  const { post } = await visible(ctx, id);
  return {
    id,
    status: post.status,
    scheduledAt: isoOrNull(post.scheduledAt),
    revision: revisionOf(post),
  };
}

/** A refusal by a network's rule names the accounts concerned, not only the network. */
function settle<T extends { ok: true }>(result: T | Failure, detail: PostDetail): T {
  if (result.ok || !result.problems) return unwrap(result);
  throw new OperationError(result.status, result.code, result.message, {
    problems: result.problems.map((p) => ({
      network: p.network,
      message: `${detail.deliveries
        .filter((d) => d.network === p.network)
        .map((d) => d.accountName)
        .join(", ")}: ${p.message}`,
    })),
  });
}

function clock(ctx: OperationContext, local: string): Date {
  requireZone(ctx);
  const at = fromLocalInput(local, ctx.studio.timeZone);
  if (!at) throw new OperationError(400, "bad_time", PUBLISH_MESSAGES.badTime);
  return at;
}

const whenFields = {
  at: localTime.optional(),
  nextFreeSlot: z
    .literal(true)
    .optional()
    .describe("Instead of a time: the next posting time that is free on every account of the post."),
};
const oneTime = (input: { at?: string | undefined; nextFreeSlot?: true | undefined }) =>
  (input.at === undefined) !== (input.nextFreeSlot === undefined);

const social: Operation[] = [
  operation({
    name: "list_social_posts",
    title: "List social posts",
    description:
      "Social posts with their state, newest first, and for each account whether it went out, its address on the network and why it failed. Drafts are included. Read one with read_social_post for its full text.",
    area: "social",
    scope: "read",
    permissions: ["social.draft"],
    http: { method: "GET", path: "/social-posts" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      status: status.optional().describe("Only posts in this state."),
      app: appField.optional().describe("Only posts to accounts of this app."),
      network: networkField.optional().describe("Only posts to accounts on this network."),
      search: z.string().max(100).optional().describe("Only posts with these words in the main text."),
      ...pageInput,
    }),
    output: z.object({
      items: z
        .array(
          z.object({
            id: stateFields.id,
            excerpt: z.string().describe("The start of the text."),
            status: stateFields.status,
            scheduledAt: stateFields.scheduledAt,
            author: z.string().describe("Who wrote it."),
            accounts: z.array(z.object(accountResult)).describe("Where it goes, and what happened there."),
            createdAt: time,
            revision,
          }),
        )
        .describe("The posts of this page."),
      ...pageOutput,
    }),
    async run(ctx, input) {
      if (input.app) await requireApp(ctx, input.app);
      const all = await listSocialPosts(await ctx.studio.publishing(), ctx.session, {
        status: input.status ?? null,
      });
      const { app, network } = input;
      const words = input.search?.trim().toLowerCase() ?? "";
      const page = pageOf(
        all.filter(
          (p) =>
            (!app || p.accounts.some((a) => a.apps.includes(app))) &&
            (!network || p.accounts.some((a) => a.network === network)) &&
            p.post.mainText.toLowerCase().includes(words),
        ),
        (p) => createdKey(p.post),
        input,
      );
      return {
        items: page.items.map(({ post, accounts }) => ({
          id: post.id,
          excerpt: post.mainText.slice(0, 200),
          status: post.status,
          scheduledAt: isoOrNull(post.scheduledAt),
          author: post.authorName,
          accounts: accounts.map(({ id, network, name, status, remoteUrl, publishedAt, lastError }) => ({
            id,
            network,
            name,
            status,
            url: remoteUrl,
            publishedAt: isoOrNull(publishedAt),
            error: lastError,
          })),
          createdAt: iso(post.createdAt),
          revision: revisionOf(post),
        })),
        nextCursor: page.nextCursor,
      };
    },
  }),

  operation({
    name: "read_social_post",
    title: "Read a social post",
    description:
      "One social post: text, versions per network, files, accounts, what a network would refuse, and for each account whether it was sent.",
    area: "social",
    scope: "read",
    permissions: ["social.draft"],
    http: { method: "GET", path: "/social-posts/{id}" },
    marks: { destructive: false, public: false },
    input: z.strictObject(postId),
    output: z.object({
      ...stateFields,
      text: z.string().describe("The main text."),
      link: z.string().nullable().describe("The address shared with it."),
      firstComment: firstCommentField,
      shortLinks: shortLinksField,
      versions: versionsField,
      files: z
        .array(
          z.object({
            id: z.uuid().describe("The file's ID."),
            name: z.string().describe("The file's name."),
            type: z.string().describe("Its media type."),
          }),
        )
        .describe("Images or a video, in order."),
      author: z.string().describe("Who wrote it."),
      reviewNote: z.string().nullable().describe("The approver's note when it was sent back."),
      accounts: z
        .array(
          z.object({
            ...accountResult,
            thread: z
              .object({
                status: z.enum(["waiting", "sending", "published", "failed"]).describe("How far it is."),
                sent: z.number().int().describe("Posts of the thread that are out, the first one counted."),
                total: z.number().int().describe("Posts the thread has."),
                error: z.string().nullable().describe("Why it is waiting or failed."),
              })
              .nullable()
              .describe("The rest of the thread, or null when this copy is a single post or not out yet."),
            firstComment: z
              .object({
                status: z.enum(["waiting", "sending", "published", "failed"]).describe("How far it is."),
                error: z.string().nullable().describe("Why it is waiting or failed."),
              })
              .nullable()
              .describe("The first comment under this copy, or null when there is none."),
            clicks: z
              .number()
              .int()
              .nullable()
              .describe("Clicks on the short links of this copy, or null when it was sent without any."),
          }),
        )
        .describe("Each account with its result."),
      problems,
      createdAt: time,
      studioUrl: z.string().describe("Where a person opens it in the Studio."),
    }),
    async run(ctx, input) {
      const detail = await visible(ctx, input.id);
      const { post, deliveries } = detail;
      const files = detail.media.filter((m) => mediaInScope(ctx.session, m));
      // A post that is out, or on its way, has passed the checks: only a draft or a waiting one can still have problems.
      const checked =
        post.status === "draft" || post.status === "waiting_approval"
          ? await checkSocialPost(await ctx.studio.publishing(), ctx.session, {
              mainText: post.mainText,
              link: post.link,
              firstComment: post.firstComment,
              mediaIds: files.map((m) => m.id),
              variants: post.variants as Variants,
              accountIds: deliveries.map((d) => d.accountId),
            })
          : null;
      return {
        id: post.id,
        status: post.status,
        scheduledAt: isoOrNull(post.scheduledAt),
        revision: revisionOf(post),
        text: post.mainText,
        link: post.link,
        firstComment: post.firstComment,
        shortLinks: post.shortLinks,
        versions: post.variants as Variants,
        files: files.map((m) => ({ id: m.id, name: m.fileName, type: m.mimeType })),
        author: post.authorName,
        reviewNote: post.reviewNote,
        accounts: deliveries.map((d) => ({
          id: d.accountId,
          network: d.network,
          name: d.accountName,
          status: d.status,
          url: d.remoteUrl,
          publishedAt: isoOrNull(d.publishedAt),
          error: d.lastError,
          thread: followUps(post, d).thread,
          firstComment: followUps(post, d).comment,
          clicks: detail.clicks.get(d.id) ?? null,
        })),
        problems: !checked
          ? []
          : checked.ok
            ? problemsOf(checked.check, checked.accounts)
            : [{ network: null, accounts: [], message: checked.message }],
        createdAt: iso(post.createdAt),
        studioUrl: postUrl(ctx, post.id),
      };
    },
  }),

  operation({
    name: "check_social_post",
    title: "Check a social post against the networks' rules",
    description:
      "Checks a text with its files against the rules of the chosen accounts' networks: length, media, titles. Nothing is saved.",
    area: "social",
    scope: "read",
    permissions: ["social.draft"],
    http: { method: "POST", path: "/social-posts/check" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      text: textField,
      accountIds: accountIds.min(1),
      link: linkField.optional(),
      firstComment: firstCommentField.optional(),
      shortLinks: shortLinksField.optional(),
      fileIds: fileIds.optional(),
      versions: versionsField.optional(),
    }),
    output: z.object({
      ok: z.boolean().describe("Whether every network would take it."),
      networks: z
        .array(
          z.object({
            network: networkField,
            characters: z.number().int().describe("As this network counts them."),
            maxCharacters: z.number().int().describe("What it allows."),
          }),
        )
        .describe("The length per network."),
      problems,
    }),
    async run(ctx, input) {
      const { check, accounts } = unwrap(
        await checkSocialPost(await ctx.studio.publishing(), ctx.session, {
          mainText: input.text,
          link: input.link ?? null,
          firstComment: input.firstComment,
          shortLinks: input.shortLinks,
          mediaIds: input.fileIds ?? [],
          variants: (input.versions ?? {}) as Variants,
          accountIds: input.accountIds,
        }),
      );
      return {
        ok: check.ok,
        networks: Object.values(check.byNetwork).map((n) => ({
          network: n.network,
          characters: n.count,
          maxCharacters: n.max,
        })),
        problems: problemsOf(check, accounts),
      };
    },
  }),

  operation({
    name: "create_social_post",
    title: "Create a social post draft",
    description:
      "Saves a draft. Nothing is sent. The answer names what a network would refuse. Then use queue_social_post.",
    area: "social",
    scope: "write",
    permissions: ["social.draft"],
    http: { method: "POST", path: "/social-posts" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      text: textField,
      accountIds: accountIds.optional(),
      link: linkField.optional(),
      firstComment: firstCommentField.optional(),
      shortLinks: shortLinksField.optional(),
      fileIds: fileIds.optional(),
      versions: versionsField.optional(),
    }),
    output: z.object({
      ...stateFields,
      problems,
      studioUrl: z.string().describe("Where a person opens it in the Studio."),
      message,
    }),
    async run(ctx, input) {
      const saved = unwrap(
        await saveSocialPost(
          await ctx.studio.publishing(),
          ctx.session,
          {
            mainText: input.text,
            link: input.link ?? null,
            firstComment: input.firstComment,
            shortLinks: input.shortLinks,
            mediaIds: input.fileIds ?? [],
            variants: (input.versions ?? {}) as Variants,
            accountIds: input.accountIds ?? [],
          },
          { ip: ctx.actor.ip },
        ),
      );
      return savedAnswer(ctx, saved, "Saved as a draft. Nothing is sent.");
    },
  }),

  operation({
    name: "update_social_post",
    title: "Change a social post draft",
    description:
      "Changes the given fields of a draft and leaves the others. Only drafts can be changed: use social_post_to_drafts first for one in the queue.",
    area: "social",
    scope: "write",
    permissions: ["social.draft"],
    http: { method: "PATCH", path: "/social-posts/{id}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({
      ...postId,
      revision: revisionField,
      text: textField.optional(),
      accountIds: accountIds.optional().describe("Replaces the chosen accounts."),
      link: linkField.optional(),
      firstComment: firstCommentField.optional(),
      shortLinks: shortLinksField.optional(),
      fileIds: fileIds.optional().describe("Replaces the attached files, in this order."),
      versions: versionsField.optional().describe("Replaces all versions per network."),
    }),
    output: z.object({ ...stateFields, problems, message }),
    async run(ctx, input) {
      const { post, deliveries } = await visible(ctx, input.id);
      requireRevision(post, input.revision);
      const saved = unwrap(
        await saveSocialPost(
          await ctx.studio.publishing(),
          ctx.session,
          {
            mainText: input.text ?? post.mainText,
            link: input.link === undefined ? post.link : input.link,
            firstComment: input.firstComment === undefined ? post.firstComment : input.firstComment,
            shortLinks: input.shortLinks ?? post.shortLinks,
            mediaIds: input.fileIds ?? post.mediaIds,
            variants: (input.versions ?? post.variants) as Variants,
            accountIds: input.accountIds ?? deliveries.map((d) => d.accountId),
          },
          { id: input.id, ip: ctx.actor.ip },
        ),
      );
      return savedAnswer(ctx, saved, "Saved. Nothing is sent.");
    },
  }),

  operation({
    name: "queue_social_post",
    title: "Put a social post in the queue",
    description:
      "Schedules a draft for a time or the next free posting time. Without the publish scope, or when the member may not schedule, it waits for approval instead: see status and message. To send at once use send_social_post_now.",
    area: "social",
    scope: "write",
    permissions: ["social.draft"],
    http: { method: "POST", path: "/social-posts/{id}/queue" },
    marks: { destructive: false, public: true },
    input: z.strictObject({ ...postId, ...whenFields }),
    output: stateOutput,
    async run(ctx, input) {
      if (!oneTime(input))
        throw new OperationError(400, "time_needed", "Give a time, or nextFreeSlot, and not both.");
      requireZone(ctx);
      const deps = await ctx.studio.publishing();
      const detail = await visible(ctx, input.id);
      if (detail.deliveries.length === 0)
        throw new OperationError(400, "no_accounts", PUBLISH_MESSAGES.noAccounts);
      const at = input.at
        ? clock(ctx, input.at)
        : await nextFreeSlotFor(
            deps.accounts,
            detail.deliveries.map((d) => d.accountId),
            ctx.studio.timeZone,
            { exceptPostId: input.id },
          );
      if (!at) throw new OperationError(409, "no_free_slot", PUBLISH_MESSAGES.noFreeSlot);
      const result = settle(
        await scheduleSocialPost(deps, ctx.session, input.id, { at, ip: ctx.actor.ip }),
        detail,
      );
      return {
        ...(await stateOf(ctx, input.id)),
        message:
          result.status === "queued"
            ? `Scheduled for ${spoken(ctx, at)}.`
            : `Not scheduled yet: it waits for approval, for ${spoken(ctx, at)}. Nothing is sent before someone approves it.`,
      };
    },
  }),

  operation({
    name: "send_social_post_now",
    title: "Send a social post now",
    description:
      "Sends a draft, a scheduled or a missed post to its accounts at once. A post that waits for approval has to be approved first.",
    area: "social",
    scope: "publish",
    permissions: ["social.schedule"],
    http: { method: "POST", path: "/social-posts/{id}/send-now" },
    marks: { destructive: false, public: true },
    input: z.strictObject(postId),
    output: stateOutput,
    async run(ctx, input) {
      const deps = await ctx.studio.publishing();
      const detail = await visible(ctx, input.id);
      const { ip } = ctx.actor;
      if (detail.post.status === "draft")
        settle(await scheduleSocialPost(deps, ctx.session, input.id, { at: null, ip }), detail);
      else settle(await publishNow(deps, ctx.session, input.id, { ip }), detail);
      return {
        ...(await stateOf(ctx, input.id)),
        message: "It is being sent. Read the post in a minute for the result on each account.",
      };
    },
  }),

  operation({
    name: "social_post_to_drafts",
    title: "Move a social post back to drafts",
    description:
      "Takes a waiting, scheduled or missed post out of the queue, so it can be changed. It is not sent.",
    area: "social",
    scope: "write",
    permissions: ["social.draft"],
    http: { method: "POST", path: "/social-posts/{id}/to-drafts" },
    marks: { destructive: false, public: false },
    input: z.strictObject(postId),
    output: stateOutput,
    async run(ctx, input) {
      unwrap(await toDrafts(await ctx.studio.publishing(), ctx.session, input.id, { ip: ctx.actor.ip }));
      return { ...(await stateOf(ctx, input.id)), message: "Back in drafts. It is not sent." };
    },
  }),

  operation({
    name: "approve_social_post",
    title: "Approve a social post",
    description:
      "Approves a waiting post into the queue. Give a time when its own has passed or it has none; the author is told.",
    area: "social",
    scope: "publish",
    permissions: ["social.approve"],
    http: { method: "POST", path: "/social-posts/{id}/approve" },
    marks: { destructive: false, public: true },
    input: z.strictObject({ ...postId, at: localTime.optional() }),
    output: stateOutput,
    async run(ctx, input) {
      const detail = await visible(ctx, input.id);
      const result = settle(
        await approveSocialPost(await ctx.studio.publishing(), ctx.session, input.id, {
          at: input.at ? clock(ctx, input.at) : null,
          ip: ctx.actor.ip,
        }),
        detail,
      );
      return {
        ...(await stateOf(ctx, input.id)),
        message: `Approved. Scheduled for ${spoken(ctx, result.scheduledAt)}.`,
      };
    },
  }),

  operation({
    name: "send_back_social_post",
    title: "Send a social post back",
    description: "Returns a waiting post to its author's drafts with a note that says what to change.",
    area: "social",
    scope: "publish",
    permissions: ["social.approve"],
    http: { method: "POST", path: "/social-posts/{id}/send-back" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      ...postId,
      note: z.string().min(1).max(1000).describe("What the author should change."),
    }),
    output: stateOutput,
    async run(ctx, input) {
      unwrap(
        await sendBackSocialPost(await ctx.studio.publishing(), ctx.session, input.id, {
          note: input.note,
          ip: ctx.actor.ip,
        }),
      );
      return { ...(await stateOf(ctx, input.id)), message: "Sent back to the author with your note." };
    },
  }),

  operation({
    name: "move_social_post",
    title: "Move a social post to another time",
    description:
      "Gives a waiting, scheduled or missed post another time, or the next free posting time. A waiting post keeps waiting for approval.",
    area: "social",
    scope: "publish",
    permissions: ["social.draft"],
    http: { method: "POST", path: "/social-posts/{id}/move" },
    marks: { destructive: false, public: true },
    input: z.strictObject({ ...postId, ...whenFields }),
    output: stateOutput,
    async run(ctx, input) {
      if (!oneTime(input))
        throw new OperationError(400, "time_needed", "Give a time, or nextFreeSlot, and not both.");
      requireZone(ctx);
      const result = unwrap(
        await rescheduleSocialPost(await ctx.studio.publishing(), ctx.session, input.id, {
          at: input.at ? clock(ctx, input.at) : null,
          ...(input.nextFreeSlot ? { slot: "next" as const } : {}),
          zone: ctx.studio.timeZone,
          ip: ctx.actor.ip,
        }),
      );
      return {
        ...(await stateOf(ctx, input.id)),
        message:
          result.status === "queued"
            ? `Moved to ${spoken(ctx, result.scheduledAt)}.`
            : `Moved to ${spoken(ctx, result.scheduledAt)}. It still waits for approval.`,
      };
    },
  }),

  operation({
    name: "retry_social_post",
    title: "Retry a failed social post",
    description:
      "Sends a post again to the accounts where it failed, and only to them. Accounts that have it are not touched.",
    area: "social",
    scope: "publish",
    permissions: ["social.schedule"],
    http: { method: "POST", path: "/social-posts/{id}/retry" },
    marks: { destructive: false, public: true },
    input: z.strictObject({
      ...postId,
      accountId: idField("one account, to retry only that one").optional(),
    }),
    output: stateOutput,
    async run(ctx, input) {
      const { retried } = unwrap(
        await retryFailedDeliveries(await ctx.studio.publishing(), ctx.session, input.id, {
          accountId: input.accountId ?? null,
          ip: ctx.actor.ip,
        }),
      );
      return {
        ...(await stateOf(ctx, input.id)),
        message: `Trying ${retried} account${retried === 1 ? "" : "s"} again. Read the post in a minute for the result.`,
      };
    },
  }),

  operation({
    name: "duplicate_social_post",
    title: "Copy a social post",
    description:
      "Makes a new draft from any post, also one that was sent. The time, the results and the approval stay with the first one.",
    area: "social",
    scope: "write",
    permissions: ["social.draft"],
    http: { method: "POST", path: "/social-posts/{id}/duplicate" },
    marks: { destructive: false, public: false },
    input: z.strictObject(postId),
    output: stateOutput.extend({ studioUrl: z.string().describe("The page of the copy in the Studio.") }),
    async run(ctx, input) {
      const { id, missing } = unwrap(
        await duplicateSocialPost(await ctx.studio.publishing(), ctx.session, input.id, {
          ip: ctx.actor.ip,
        }),
      );
      const without = [
        ...missing.accounts,
        ...(missing.files > 0 ? [missing.files === 1 ? "1 file" : `${missing.files} files`] : []),
      ];
      return {
        ...(await stateOf(ctx, id)),
        studioUrl: postUrl(ctx, id),
        message: `The copy is a draft.${without.length > 0 ? ` It goes without ${without.join(", ")}, which you cannot use.` : ""}`,
      };
    },
  }),

  operation({
    name: "delete_social_draft",
    title: "Delete the draft of a social post",
    description:
      "Deletes a draft for good. A post in the queue goes back to drafts first, one that was sent stays.",
    area: "social",
    scope: "write",
    permissions: ["social.draft"],
    http: { method: "DELETE", path: "/social-posts/{id}" },
    marks: { destructive: true, public: false },
    input: z.strictObject(postId),
    output: z.object({ id: postId.id, message }),
    async run(ctx, input) {
      unwrap(
        await deleteSocialDraft(await ctx.studio.publishing(), ctx.session, input.id, { ip: ctx.actor.ip }),
      );
      return { id: input.id, message: "The draft is deleted." };
    },
  }),

  operation({
    name: "close_client_page",
    title: "Close the page a client sees",
    description:
      "Ends the page that shows a post to a client, at once. A new one is made in the Studio, which shows its address once.",
    area: "social",
    scope: "write",
    permissions: ["social.draft"],
    http: { method: "DELETE", path: "/social-posts/{id}/client-page" },
    marks: { destructive: true, public: false },
    input: z.strictObject(postId),
    output: z.object({ id: postId.id, message }),
    async run(ctx, input) {
      unwrap(await endShare(await ctx.studio.publishing(), ctx.session, input.id, { ip: ctx.actor.ip }));
      return { id: input.id, message: "The page is closed. Its address shows nothing any more." };
    },
  }),
];

/** What saving a draft answers: its state and what a network would refuse. */
async function savedAnswer(ctx: OperationContext, saved: { id: string; check: ComposeCheck }, words: string) {
  const { deliveries } = await visible(ctx, saved.id);
  const found = problemsOf(
    saved.check,
    deliveries.map((d) => ({ network: d.network, name: d.accountName })),
  );
  const networks = [...new Set(found.map((p) => NETWORK_NAMES[p.network]))].join(", ");
  return {
    ...(await stateOf(ctx, saved.id)),
    problems: found,
    studioUrl: postUrl(ctx, saved.id),
    message: found.length === 0 ? words : `${words} ${networks} would refuse it as it is: see problems.`,
  };
}

export const socialOperations: readonly Operation[] = social;
