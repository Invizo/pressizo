import { AI_PROVIDER_IDS } from "@studio/core/ai/catalogue";
import { PLAN_PERMISSIONS } from "@studio/core/plan/access";
import { getIdea, updateIdea } from "@studio/core/plan/ideas";
import {
  LEAD_DAYS,
  listAutopilotRules,
  saveAutopilotRule,
  switchAutopilotOff,
} from "@studio/networks/autopilot/rules";
import { z } from "zod";
import { idField, notFound, operation, unwrap, type Operation, type OperationContext } from "../operation";
import { appField, requireApp } from "./studio";

/**
 * Autopilot, which writes social posts from planned ideas with the AI key of whoever switched it on. Only the assistant
 * has these: a connected tool does not decide that something writes and posts by itself.
 */

const message = z.string().describe("What happened, in words for people.");
const link = z.string().describe("The page in the Studio.");
const done = z.object({ link, message });
const answer = (ctx: OperationContext, text: string, path = "/plan/autopilot") => ({
  link: new URL(path, ctx.studio.appUrl).href,
  message: text,
});

const PLAN = { area: "plan", scope: "write", only: "assistant", permissions: ["social.draft"] } as const;
const PLAIN = { destructive: false, public: false };

const app = appField.nullable().describe("The app's short name. null: ideas that belong to no app.");
const rule = {
  allIdeas: z.boolean().describe("true: every planned idea. false: only ideas it is switched on for."),
  accountIds: z.array(z.uuid()).min(1).max(100).describe("The accounts it writes for."),
  writingSkillId: z.uuid().nullable().describe("The writing skill for ideas without one of their own."),
  service: z.enum(AI_PROVIDER_IDS).describe("The AI service. The person needs a key and a model for it."),
  leadDays: z
    .number()
    .int()
    .min(LEAD_DAYS.min)
    .max(LEAD_DAYS.max)
    .describe("How many days before the planned day it writes."),
  direct: z
    .boolean()
    .describe("true: posts go out without anyone approving them. false: they wait for approval."),
};

export const autopilotOperations: readonly Operation[] = [
  operation({
    ...PLAN,
    name: "get_autopilot",
    title: "Show how Autopilot works",
    description: "For every app Autopilot was set up for: whether it is on, and how it writes.",
    scope: "read",
    http: { method: "GET", path: "/autopilot" },
    marks: PLAIN,
    input: z.strictObject({}),
    output: z.object({
      items: z.array(
        z.object({
          app,
          on: z.boolean().describe("Whether it is on."),
          ...rule,
          accountIds: z.array(z.uuid()).describe("The accounts it writes for."),
          service: z.string().describe("The AI service."),
          leadDays: z.number().int().describe("How many days before the planned day it writes."),
        }),
      ),
    }),
    async run({ studio, session }) {
      return {
        items: (await listAutopilotRules(studio.db, session)).map((r) => ({
          app: r.appSlug,
          on: r.enabled,
          allIdeas: r.allIdeas,
          accountIds: r.accountIds,
          writingSkillId: r.skillId,
          service: r.provider,
          leadDays: r.leadDays,
          direct: r.direct,
        })),
      };
    },
  }),

  operation({
    ...PLAN,
    name: "switch_autopilot_on",
    title: "Switch Autopilot on, or change how it writes",
    description:
      "Autopilot then writes social posts from the planned ideas of this app, with the person's own AI key and permissions. Send every field, also the ones that stay.",
    scope: "publish",
    http: { method: "PUT", path: "/autopilot" },
    // With `direct` the posts it writes go out by themselves.
    marks: { destructive: false, public: true },
    input: z.strictObject({ app, ...rule }),
    output: done,
    async run(ctx, { app: appSlug, writingSkillId, service, ...input }) {
      unwrap(
        await saveAutopilotRule(
          { accounts: await ctx.studio.accounts(), ai: ctx.studio.ai() },
          ctx.session,
          { ...input, appSlug, skillId: writingSkillId, provider: service },
          { ip: ctx.actor.ip },
        ),
      );
      return answer(ctx, "Autopilot is on.");
    },
  }),

  operation({
    ...PLAN,
    name: "switch_autopilot_off",
    title: "Switch Autopilot off",
    description: "Autopilot writes nothing more for this app. Its settings and the posts it wrote stay.",
    http: { method: "DELETE", path: "/autopilot" },
    marks: PLAIN,
    input: z.strictObject({ app }),
    output: done,
    async run(ctx, { app: appSlug }) {
      if (appSlug !== null) await requireApp(ctx, appSlug);
      unwrap(await switchAutopilotOff(ctx.studio.db, ctx.session, appSlug, { ip: ctx.actor.ip }));
      return answer(ctx, "Autopilot is off.");
    },
  }),

  operation({
    ...PLAN,
    name: "set_idea_autopilot",
    title: "Switch Autopilot on or off for one idea",
    description:
      "Decides for a single idea whether Autopilot writes from it. null goes back to what holds for its app.",
    permissions: PLAN_PERMISSIONS,
    http: { method: "PATCH", path: "/ideas/{id}/autopilot" },
    marks: PLAIN,
    input: z.strictObject({
      id: idField("the idea"),
      autopilot: z
        .boolean()
        .nullable()
        .describe("true writes from it, false never does, null as for its app."),
    }),
    output: done,
    async run(ctx, { id, autopilot }) {
      if (!(await getIdea(ctx.studio.db, ctx.session, id))) throw notFound("That idea");
      unwrap(
        await updateIdea(
          ctx.studio.db,
          ctx.session,
          id,
          { autopilot },
          { ip: ctx.actor.ip, timeZone: ctx.studio.timeZone },
        ),
      );
      return answer(
        ctx,
        autopilot === null
          ? "This idea follows its app again."
          : autopilot
            ? "Autopilot writes from this idea."
            : "Autopilot leaves this idea alone.",
        `/plan?idea=${id}`,
      );
    },
  }),
];
