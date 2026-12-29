import { changeLinks, listAccounts } from "@studio/networks/accounts/accounts";
import { disconnectAccount } from "@studio/networks/accounts/disconnect";
import { listQueue, pauseQueue, resumeQueue } from "@studio/networks/publishing/queue";
import { setAccountSlots, slotsForAccount } from "@studio/networks/schedule/slots";
import { z } from "zod";
import {
  createdKey,
  idField,
  isoOrNull,
  operation,
  pageInput,
  pageOf,
  pageOutput,
  time,
  unwrap,
  type Operation,
} from "../operation";
import { networkField } from "./social";
import { appField, requireApp } from "./studio";

const NEXT_POSTS = 10;
const accountId = { id: idField("the social account") };
const message = z.string().describe("What happened, in words for people.");
const postingTime = z.string().describe("HH:MM in the Studio's time zone.");

export const accountsOperations: readonly Operation[] = [
  operation({
    name: "list_social_accounts",
    title: "List social accounts",
    description:
      "The connected social accounts with their state, posting times and what is in their queue. Their IDs are needed to create a social post. Connecting an account is done in the Studio.",
    area: "accounts",
    scope: "read",
    // The same as the Queue page, which shows this for each account.
    permissions: ["social.draft", "social.schedule", "social.approve", "social.accounts"],
    http: { method: "GET", path: "/accounts" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      app: appField.optional().describe("Only accounts linked to this app."),
      ...pageInput,
    }),
    output: z.object({
      items: z
        .array(
          z.object({
            id: z.uuid().describe("The account's ID."),
            network: networkField,
            name: z.string().describe("The account's name."),
            handle: z.string().nullable().describe("Its handle on the network."),
            status: z
              .enum(["connected", "reconnect_needed"])
              .describe(
                "reconnect_needed: someone has to connect it again in the Studio before it can post.",
              ),
            apps: z.array(z.string()).describe("The apps it is linked to."),
            company: z
              .boolean()
              .describe("Whether it is an account of the company, which every app can use."),
            queuePaused: z.boolean().describe("Whether its queue is paused."),
            postingTimes: z.array(postingTime).describe("Its daily posting times."),
            usesDefaultTimes: z.boolean().describe("Whether these are the workspace's default times."),
            queueLength: z
              .number()
              .int()
              .describe("Posts that are waiting, scheduled or need someone to act."),
            nextPosts: z
              .array(
                z.object({
                  id: z.uuid().describe("The social post's ID."),
                  status: z.string().describe("The post's state."),
                  at: time.nullable().describe("When it is due, UTC."),
                }),
              )
              .describe(`The first ${NEXT_POSTS} of them.`),
          }),
        )
        .describe("The accounts of this page."),
      ...pageOutput,
    }),
    async run(ctx, input) {
      const { app } = input;
      if (app) await requireApp(ctx, app);
      const deps = await ctx.studio.publishing();
      const accounts = await listAccounts(deps.accounts, ctx.session.member.appScope);
      const queues = new Map((await listQueue(deps, ctx.session)).map((g) => [g.account.id, g]));
      const page = pageOf(
        app ? accounts.filter((a) => a.apps.includes(app)) : accounts,
        (a) => createdKey({ createdAt: a.connectedAt, id: a.id }),
        input,
        "oldest",
      );
      return {
        items: page.items.map((a) => {
          const queue = queues.get(a.id);
          return {
            id: a.id,
            network: a.network,
            name: a.name,
            handle: a.handle,
            status: a.status,
            apps: a.apps,
            company: a.company,
            queuePaused: a.queuePaused,
            postingTimes: queue?.slots ?? a.slots ?? [],
            usesDefaultTimes: !a.slots?.length,
            queueLength: queue?.items.length ?? 0,
            nextPosts: (queue?.items ?? [])
              .slice(0, NEXT_POSTS)
              .map((i) => ({ id: i.postId, status: i.status, at: isoOrNull(i.at) })),
          };
        }),
        nextCursor: page.nextCursor,
      };
    },
  }),

  operation({
    name: "set_posting_times",
    title: "Set an account's posting times",
    description:
      "Replaces the daily posting times of one account. Posts that already have a time keep it. null goes back to the workspace's default times.",
    area: "accounts",
    scope: "write",
    permissions: ["social.accounts"],
    http: { method: "PUT", path: "/accounts/{id}/posting-times" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      ...accountId,
      postingTimes: z
        .array(postingTime)
        .max(48)
        .nullable()
        .describe("The times of day, for example 09:00 and 17:00, or null for the default."),
    }),
    output: z.object({
      id: accountId.id,
      postingTimes: z.array(postingTime).describe("The times in force now."),
      message,
    }),
    async run(ctx, input) {
      const deps = await ctx.studio.accounts();
      const { slots } = unwrap(
        await setAccountSlots(deps, ctx.actor, ctx.session.member.appScope, input.id, input.postingTimes),
      );
      return {
        id: input.id,
        postingTimes: slots ?? (await slotsForAccount(deps, input.id)),
        message: slots ? "Posting times saved." : "The account uses the default posting times again.",
      };
    },
  }),

  operation({
    name: "pause_account_queue",
    title: "Pause an account's queue",
    description:
      "Stops sending to one account. Its scheduled posts wait until the queue is resumed; other accounts carry on.",
    area: "accounts",
    scope: "write",
    permissions: ["social.accounts"],
    http: { method: "POST", path: "/accounts/{id}/pause" },
    marks: { destructive: false, public: false },
    input: z.strictObject(accountId),
    output: queueOutput(),
    async run(ctx, input) {
      const { paused } = unwrap(
        await pauseQueue(await ctx.studio.accounts(), ctx.actor, ctx.session.member.appScope, input.id),
      );
      return {
        id: input.id,
        queuePaused: true,
        posts: paused,
        message: `Paused. ${count(paused)} until the queue is resumed.`,
      };
    },
  }),

  operation({
    name: "resume_account_queue",
    title: "Resume an account's queue",
    description:
      "Starts sending to one account again. Posts whose time has passed while it was paused can go out at once.",
    area: "accounts",
    scope: "publish",
    permissions: ["social.accounts"],
    http: { method: "POST", path: "/accounts/{id}/resume" },
    marks: { destructive: false, public: true },
    input: z.strictObject(accountId),
    output: queueOutput(),
    async run(ctx, input) {
      const { resumed } = unwrap(
        await resumeQueue(await ctx.studio.accounts(), ctx.actor, ctx.session.member.appScope, input.id),
      );
      return {
        id: input.id,
        queuePaused: false,
        posts: resumed,
        message: `Resumed. ${resumed === 1 ? "1 post is" : `${resumed} posts are`} on the way again.`,
      };
    },
  }),

  operation({
    name: "link_social_account",
    title: "Choose the apps of a social account",
    description:
      "Sets which apps post with an account, and whether it is an account of the company that every app can use. Send all of them, also the ones that stay.",
    area: "accounts",
    scope: "write",
    only: "assistant",
    permissions: ["social.accounts"],
    http: { method: "PATCH", path: "/accounts/{id}" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      ...accountId,
      apps: z.array(appField).max(200).describe("The short names of its apps."),
      company: z.boolean().describe("true: it is an account of the company."),
    }),
    output: z.object({ id: accountId.id, message }),
    async run(ctx, { id, apps, company }) {
      const { account } = unwrap(
        await changeLinks(await ctx.studio.accounts(), ctx.actor, ctx.session.member.appScope, id, {
          apps,
          company,
        }),
      );
      return { id, message: `${account.name} is linked.` };
    },
  }),

  operation({
    name: "disconnect_social_account",
    title: "Disconnect a social account",
    description:
      "Ends the connection to an account and deletes its access. Posts that wait for it go back to drafts, posts that were sent stay. Connecting it again is done on the Accounts page.",
    area: "accounts",
    scope: "write",
    only: "assistant",
    permissions: ["social.accounts"],
    http: { method: "DELETE", path: "/accounts/{id}" },
    marks: { destructive: true, public: false },
    input: z.strictObject(accountId),
    output: z.object({ id: accountId.id, message }),
    async run(ctx, { id }) {
      const result = unwrap(
        await disconnectAccount(await ctx.studio.accounts(), ctx.actor, ctx.session.member.appScope, id),
      );
      return { id, message: result.message };
    },
  }),
];

function queueOutput() {
  return z.object({
    id: accountId.id,
    queuePaused: z.boolean().describe("Whether the queue is paused now."),
    posts: z.number().int().describe("How many posts this concerns."),
    message,
  });
}

function count(posts: number): string {
  return posts === 1 ? "1 post waits" : `${posts} posts wait`;
}
