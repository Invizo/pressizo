import { IMAGE_PROVIDER_IDS } from "@studio/core/ai/catalogue";
import { readImageModels, setImageModel } from "@studio/core/ai/settings";
import { readToolSettings, setToolSettings, TOOL_ACCESS } from "@studio/core/tools/access";
import {
  endWebsiteKey,
  listWebsiteKeys,
  pauseWebsiteAccess,
  websiteAccessPaused,
} from "@studio/core/website/keys";
import { readWorkspaceName, setWorkspaceName, WORKSPACE_NAME_MAX } from "@studio/core/workspace/name";
import { setTimeZone } from "@studio/core/workspace/time-zone";
import { z } from "zod";
import {
  idField,
  iso,
  isoOrNull,
  operation,
  OperationError,
  time,
  unwrap,
  type Operation,
  type OperationContext,
} from "../operation";

/** The settings of the whole Studio, which only an Owner changes. Only the assistant has these. */

const message = z.string().describe("What happened, in words for people.");
const link = z.string().describe("The page in the Studio.");
const done = z.object({ link, message });
const answer = (ctx: OperationContext, path: string, text: string) => ({
  link: new URL(path, ctx.studio.appUrl).href,
  message: text,
});

const SETUP = {
  area: "workspace",
  scope: "write",
  only: "assistant",
  permissions: ["workspace.setup"],
} as const;
const PLAIN = { destructive: false, public: false };

const ids = (what: string) => z.array(z.uuid()).max(500).describe(what);
const picture = z.record(z.enum(IMAGE_PROVIDER_IDS), z.string().nullable());

export const workspaceOperations: readonly Operation[] = [
  operation({
    ...SETUP,
    name: "get_workspace",
    title: "Show the settings of the workspace",
    description:
      "The name and time zone of the workspace, what connected tools may do, the keys websites read posts with, whether websites are paused, and the model that makes pictures. A website key itself is never shown.",
    scope: "read",
    http: { method: "GET", path: "/workspace" },
    marks: PLAIN,
    input: z.strictObject({}),
    output: z.object({
      name: z.string().describe("The company's name, which printed docs carry. Empty when none is given."),
      timeZone: z.string().describe("The time zone of the workspace."),
      timeZoneChosen: z.boolean().describe("false: nobody has chosen it yet, so nothing can be scheduled."),
      tools: z.object({
        access: z.enum(TOOL_ACCESS).describe("Who may connect their own tools."),
        readOnly: z.boolean().describe("Tools may only read."),
        publishing: z.boolean().describe("Tools may change what the public sees."),
        roles: z.array(z.string()).describe('With "chosen": the IDs of the roles.'),
        members: z.array(z.string()).describe('With "chosen": the IDs of the members.'),
      }),
      websites: z.object({
        paused: z.boolean().describe("true: no website gets posts or pictures now."),
        keys: z.array(
          z.object({
            id: z.uuid().describe("The key's ID."),
            name: z.string().describe("Its name."),
            app: z.string().describe("The short name of the app whose posts it reads."),
            lastFour: z.string().describe("Its last four characters."),
            until: time.nullable().describe("When it ends, UTC. null: it works until it is ended."),
            expired: z.boolean().describe("true: it does not work any more."),
            lastUsed: time.nullable().describe("When it was last used, UTC."),
          }),
        ),
      }),
      pictureModels: picture.describe("The model that makes pictures, per AI service. null: none is chosen."),
    }),
    async run({ studio }) {
      const [name, tools, paused, keys, pictureModels] = await Promise.all([
        readWorkspaceName(studio.db),
        readToolSettings(studio.db),
        websiteAccessPaused(studio.db),
        listWebsiteKeys({ db: studio.db, now: studio.now }),
        readImageModels(studio.db),
      ]);
      return {
        name,
        timeZone: studio.timeZone,
        timeZoneChosen: !studio.zoneMissing,
        tools: { ...tools, roles: tools.roles ?? [], members: tools.members ?? [] },
        websites: {
          paused,
          keys: keys.map((k) => ({
            id: k.id,
            name: k.name,
            app: k.app,
            lastFour: k.lastFour,
            until: isoOrNull(k.expiresAt),
            expired: k.expired,
            lastUsed: k.lastUsedAt && iso(k.lastUsedAt),
          })),
        },
        pictureModels,
      };
    },
  }),

  operation({
    ...SETUP,
    name: "set_workspace_name",
    title: "Change the name of the company",
    description: "Sets the name that printed docs carry. An empty one takes it away.",
    http: { method: "PUT", path: "/workspace/name" },
    marks: PLAIN,
    input: z.strictObject({ name: z.string().max(WORKSPACE_NAME_MAX).describe("The name.") }),
    output: done,
    async run(ctx, input) {
      const { name } = unwrap(await setWorkspaceName(ctx.studio.db, ctx.actor, input.name));
      return answer(ctx, "/settings", name ? `The company is called ${name}.` : "The name is taken away.");
    },
  }),

  operation({
    ...SETUP,
    name: "set_time_zone",
    title: "Change the time zone",
    description:
      "Sets the time zone every time in the Studio is read and shown in. Posts that have a time keep their moment.",
    http: { method: "PUT", path: "/workspace/time-zone" },
    marks: PLAIN,
    input: z.strictObject({
      timeZone: z.string().min(1).max(64).describe("An IANA name, for example Asia/Dhaka or Europe/Berlin."),
    }),
    output: done,
    async run(ctx, { timeZone }) {
      const { studio } = ctx;
      const before = studio.zoneMissing ? undefined : studio.timeZone;
      const result = await setTimeZone(studio.db, ctx.actor, timeZone, before);
      if (!result.ok)
        throw new OperationError(400, "invalid_input", "That is not a time zone the Studio knows.", {
          problems: [{ field: "timeZone", message: "Send a name such as Europe/Berlin." }],
        });
      return answer(ctx, "/settings", `Times are now in ${result.zone}.`);
    },
  }),

  operation({
    ...SETUP,
    name: "set_tool_rules",
    title: "Change what connected tools may do",
    description:
      "Decides who may connect their own tools and what tools may do. It applies to the next call of every tool. Send every field, also the ones that stay.",
    http: { method: "PUT", path: "/workspace/tools" },
    marks: { destructive: false, public: false, access: true },
    input: z.strictObject({
      access: z
        .enum(TOOL_ACCESS)
        .describe("off stops every tool. owners, everyone, or chosen with roles and members."),
      readOnly: z.boolean().describe("true: tools may only read, whatever they were allowed."),
      publishing: z.boolean().describe("true: tools may change what the public sees."),
      roles: ids('Only with "chosen": the IDs of roles that may.').optional(),
      members: ids('Only with "chosen": the IDs of members that may.').optional(),
    }),
    output: done,
    async run(ctx, { access, readOnly, publishing, roles = [], members = [] }) {
      unwrap(
        await setToolSettings(ctx.studio.db, ctx.actor, { access, readOnly, publishing, roles, members }),
      );
      return answer(ctx, "/developers/mcp", "The rules for connected tools are saved.");
    },
  }),

  operation({
    ...SETUP,
    name: "pause_websites",
    title: "Pause every website, or let them go on",
    description:
      "Paused, no website gets posts or pictures from the Studio, whatever key it has. The keys stay as they are.",
    scope: "publish",
    http: { method: "PUT", path: "/workspace/websites" },
    marks: { destructive: false, public: true },
    input: z.strictObject({ paused: z.boolean().describe("true pauses them, false lets them go on.") }),
    output: done,
    async run(ctx, { paused }) {
      await pauseWebsiteAccess(ctx.studio.db, ctx.actor, paused);
      return answer(
        ctx,
        "/developers/api",
        paused ? "No website gets anything from the Studio now." : "Websites get posts and pictures again.",
      );
    },
  }),

  operation({
    ...SETUP,
    name: "end_website_key",
    title: "End a website key",
    description:
      "Ends a key for good. A website that still uses it gets no posts any more. A new key is made on the page, where it is shown once.",
    scope: "publish",
    http: { method: "DELETE", path: "/workspace/website-keys/{id}" },
    marks: { destructive: true, public: true },
    input: z.strictObject({ id: idField("the key, as get_workspace gives it") }),
    output: done,
    async run(ctx, { id }) {
      unwrap(await endWebsiteKey({ db: ctx.studio.db, now: ctx.studio.now }, ctx.actor, id));
      return answer(ctx, "/developers/api", "The key has ended.");
    },
  }),

  operation({
    ...SETUP,
    name: "set_picture_model",
    title: "Choose the model that makes pictures",
    description:
      "Sets which model of an AI service makes pictures for posts. An empty one takes the choice away.",
    http: { method: "PUT", path: "/workspace/picture-model" },
    marks: PLAIN,
    input: z.strictObject({
      service: z.enum(IMAGE_PROVIDER_IDS).describe("The AI service."),
      model: z.string().max(200).describe("The model's ID as the service lists it."),
    }),
    output: done,
    async run(ctx, { service, model }) {
      if (!(await setImageModel(ctx.studio.db, ctx.actor, service, model)))
        throw new OperationError(
          422,
          "model_malformed",
          "Send a model ID such as the ones the service lists.",
        );
      return answer(
        ctx,
        "/settings",
        model.trim() ? `${model.trim()} makes the pictures.` : "No model is chosen.",
      );
    },
  }),
];
