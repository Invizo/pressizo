import { AI_PROVIDER_IDS, AI_PROVIDERS, isModelId } from "@studio/core/ai/catalogue";
import { chooseAi, disconnectAi, fixedModel, usableKeys } from "@studio/core/ai/connection";
import { NOT_YOURS } from "@studio/core/ai/http";
import { describeDevice } from "@studio/core/auth/device";
import { BIO_MAX } from "@studio/core/auth/bio";
import { ownTheme, setOwnTheme, signOutOthers, signOutOwn, THEMES } from "@studio/core/auth/http";
import { removeOwnPicture } from "@studio/core/auth/picture";
import { ownBio, setOwnBio, setOwnName } from "@studio/core/auth/profile";
import { listActiveSessions } from "@studio/core/auth/sessions";
import { CALENDAR_PERMISSIONS } from "@studio/core/calendar/access";
import { calendarHides, showInMyCalendar } from "@studio/core/calendar/extras";
import { listNotices, markRead, unreadCount } from "@studio/core/notifications/notify";
import { z } from "zod";
import {
  idField,
  iso,
  notFound,
  operation,
  OperationError,
  time,
  unwrap,
  type Operation,
  type OperationContext,
} from "../operation";

/**
 * What a member changes about themselves, on the Settings page. Only the assistant has these, and no permission is
 * needed: each takes the member from the session, so nobody can change anyone else.
 */

const message = z.string().describe("What happened, in words for people.");
const link = z.string().describe("The page in the Studio.");
const done = z.object({ link, message });
const answer = (ctx: OperationContext, text: string) => ({
  link: new URL("/settings", ctx.studio.appUrl).href,
  message: text,
});

const MINE = { area: "my_account", scope: "write", only: "assistant", permissions: null } as const;
const PLAIN = { destructive: false, public: false };
const service = z.enum(AI_PROVIDER_IDS).describe("The AI service.");

export const myAccountOperations: readonly Operation[] = [
  operation({
    ...MINE,
    name: "get_my_account",
    title: "Show my own settings",
    description:
      "The person's name, address, theme and what they say about themselves as an author, what their Calendar shows, where they are signed in, and the AI services they connected with the model each uses. The email address, the password, the picture and AI keys are changed on the Settings page.",
    scope: "read",
    http: { method: "GET", path: "/my-account" },
    marks: PLAIN,
    input: z.strictObject({}),
    output: z.object({
      name: z.string().describe("Their name."),
      email: z.string().describe("Their email address."),
      bio: z.string().describe("What they say about themselves under their posts. Empty: nothing yet."),
      theme: z.string().describe("light, dark, or system for what their device uses."),
      signedIn: z.array(
        z.object({
          id: z.string().describe("The ID to sign it out with."),
          device: z.string().describe("The browser and system."),
          here: z.boolean().describe("true: the browser they use now."),
          lastUsed: time.describe("When it was last used, UTC."),
        }),
      ),
      ai: z.array(
        z.object({
          service: z.string().describe("The AI service."),
          model: z.string().nullable().describe("The model it uses. null: none is chosen."),
          inUse: z.boolean().describe("true: suggestions come from it."),
          team: z
            .boolean()
            .describe(
              "true: a key somebody shared with the team. The person who connected it chooses the model.",
            ),
        }),
      ),
      calendar: z.object({
        tableRows: z.boolean().describe("true: rows of tables stand in their Calendar beside the posts."),
        tasks: z.boolean().describe("true: tasks of projects stand there on the day they are due."),
      }),
    }),
    async run({ studio, session, caller }) {
      const [sessions, theme, ai, hides, bio] = await Promise.all([
        listActiveSessions(studio.auth, session.member.id),
        ownTheme(studio.auth, session),
        usableKeys(studio.ai(), session.member.id),
        calendarHides(studio.db, session),
        ownBio(studio.auth, session),
      ]);
      return {
        name: session.member.name,
        email: session.member.email,
        bio,
        theme: theme ?? "system",
        signedIn: sessions.map((s) => ({
          id: s.id,
          device: describeDevice(s.userAgent),
          here: s.id === caller.sessionId,
          lastUsed: iso(s.lastUsedAt),
        })),
        ai: ai.connected.map((c) => ({
          service: c.provider,
          model: c.model,
          inUse: c.provider === ai.inUse,
          team: ai.team,
        })),
        calendar: { tableRows: !hides.includes("rows"), tasks: !hides.includes("tasks") },
      };
    },
  }),

  operation({
    ...MINE,
    name: "set_my_name",
    title: "Change my name",
    description:
      "Changes the person's own name in the Studio and, on websites that show authors, under all their posts. Activity from before keeps the old one.",
    http: { method: "PUT", path: "/my-account/name" },
    marks: PLAIN,
    input: z.strictObject({ name: z.string().max(200).describe("The name. Empty: the address is shown.") }),
    output: done,
    async run(ctx, input) {
      const { name } = unwrap(await setOwnName(ctx.studio.auth, ctx.session, ctx.actor.ip, input.name));
      return answer(ctx, name ? `Your name is ${name}.` : "Your address is shown instead of a name.");
    },
  }),

  operation({
    ...MINE,
    name: "set_my_bio",
    title: "Change what I say about myself",
    description:
      "Changes the short text about the person that websites showing authors put under every post they wrote, together with their picture. Only what the person said about themselves; nothing is made up.",
    http: { method: "PUT", path: "/my-account/bio" },
    marks: { destructive: false, public: true },
    input: z.strictObject({
      bio: z
        .string()
        .max(2000)
        .describe(
          `One paragraph of plain text, best 30 to 50 words, at most ${BIO_MAX} characters, without an email address. Empty: websites show only the name.`,
        ),
    }),
    output: done,
    async run(ctx, input) {
      const { bio } = unwrap(await setOwnBio(ctx.studio.auth, ctx.session, ctx.actor.ip, input.bio));
      return answer(ctx, bio ? "The text about you is saved." : "The text about you is removed.");
    },
  }),

  operation({
    ...MINE,
    name: "set_my_theme",
    title: "Change my theme",
    description: "Switches the Studio to light or dark for the person, or to what their device uses.",
    http: { method: "PUT", path: "/my-account/theme" },
    marks: PLAIN,
    input: z.strictObject({ theme: z.enum(THEMES).describe("system follows the device.") }),
    output: done.extend({ theme: z.enum(THEMES).describe("The theme now.") }),
    async run(ctx, { theme }) {
      await setOwnTheme(ctx.studio.auth, ctx.session, theme);
      return {
        ...answer(ctx, theme === "system" ? "The theme follows your device." : `The theme is ${theme}.`),
        theme,
      };
    },
  }),

  operation({
    ...MINE,
    permissions: CALENDAR_PERMISSIONS,
    name: "set_my_calendar",
    title: "Change my Calendar",
    description:
      "Shows or hides the rows of tables and the tasks of projects in the person's own Calendar. Which tables show there at all is part of each table, and the same for everybody.",
    http: { method: "PUT", path: "/my-account/calendar" },
    marks: PLAIN,
    input: z.strictObject({
      tableRows: z.boolean().optional().describe("false: without the rows of tables."),
      tasks: z.boolean().optional().describe("false: without the tasks of projects."),
    }),
    output: done,
    async run(ctx, { tableRows, tasks }) {
      const { studio, session } = ctx;
      if (tableRows !== undefined) await showInMyCalendar(studio.db, session, "rows", tableRows);
      if (tasks !== undefined) await showInMyCalendar(studio.db, session, "tasks", tasks);
      const hides = await calendarHides(studio.db, session);
      const also = [
        ...(hides.includes("rows") ? [] : ["rows of tables"]),
        ...(hides.includes("tasks") ? [] : ["tasks"]),
      ].join(" and ");
      return {
        link: new URL("/calendar", studio.appUrl).href,
        message: also ? `Your Calendar shows posts, and also ${also}.` : "Your Calendar shows only posts.",
      };
    },
  }),

  operation({
    ...MINE,
    name: "remove_my_picture",
    title: "Remove my picture",
    description: "Takes the person's own profile picture away. A new one is chosen on the Settings page.",
    http: { method: "DELETE", path: "/my-account/picture" },
    marks: { destructive: true, public: false },
    input: z.strictObject({}),
    output: done,
    async run(ctx) {
      const { store } = ctx.studio.media();
      const removed = await removeOwnPicture(ctx.studio.auth, store, ctx.session, ctx.actor.ip);
      return answer(ctx, removed ? "Your picture is removed." : "You had no picture.");
    },
  }),

  operation({
    ...MINE,
    name: "sign_out_elsewhere",
    title: "Sign me out on other devices",
    description:
      "Ends the person's sign-in on one device, or on every device but the one they use now when no ID is sent.",
    http: { method: "POST", path: "/my-account/sign-out" },
    marks: { destructive: false, public: false, access: true },
    input: z.strictObject({
      sessionId: z.uuid().optional().describe("One sign-in from get_my_account. Leave out for all others."),
    }),
    output: done,
    async run(ctx, { sessionId }) {
      const { auth } = ctx.studio;
      const here = ctx.caller.sessionId ?? null;
      if (sessionId) {
        if (sessionId === here)
          throw new OperationError(
            409,
            "this_device",
            "That is the browser you use now. Sign out in the menu.",
          );
        if (!(await signOutOwn(auth, ctx.session, sessionId, here, ctx.actor.ip)))
          throw notFound("That sign-in");
        return answer(ctx, "Signed out there.");
      }
      // Without knowing which one this is, everybody would be signed out, the person here too.
      if (!here) throw new OperationError(409, "unknown_device", "Do this on the Settings page.");
      const ended = await signOutOthers(auth, ctx.session, here, ctx.actor.ip);
      return answer(
        ctx,
        ended === 0
          ? "You were signed in nowhere else."
          : `Signed out on ${ended} other ${ended === 1 ? "device" : "devices"}.`,
      );
    },
  }),

  operation({
    ...MINE,
    name: "list_my_notices",
    title: "List my notices",
    description: "The person's newest notices from the bell in the menu, the newest first.",
    scope: "read",
    http: { method: "GET", path: "/my-account/notices" },
    marks: PLAIN,
    input: z.strictObject({
      limit: z.number().int().min(1).max(100).default(20).describe("How many, at most 100."),
    }),
    output: z.object({
      unread: z.number().int().describe("How many are unread."),
      items: z.array(
        z.object({
          id: z.uuid().describe("The notice's ID."),
          text: z.string().describe("What it says."),
          page: z.string().nullable().describe("The page it leads to."),
          read: z.boolean().describe("Whether it was read."),
          at: time.describe("When it came, UTC."),
        }),
      ),
    }),
    async run({ studio, session }, { limit }) {
      const [items, unread] = await Promise.all([
        listNotices(studio.db, session.member.id, limit),
        unreadCount(studio.db, session.member.id),
      ]);
      return {
        unread,
        items: items.map((n) => ({
          id: n.id,
          text: n.message,
          page: n.link,
          read: n.read,
          at: iso(n.createdAt),
        })),
      };
    },
  }),

  operation({
    ...MINE,
    name: "mark_notices_read",
    title: "Mark my notices as read",
    description: "Marks one notice of the person as read, or all of them when no ID is sent.",
    http: { method: "POST", path: "/my-account/notices/read" },
    marks: PLAIN,
    input: z.strictObject({ noticeId: idField("the notice").optional() }),
    output: done,
    async run(ctx, { noticeId }) {
      await markRead(ctx.studio.db, ctx.session.member.id, noticeId, ctx.studio.now());
      return answer(ctx, noticeId ? "Marked as read." : "All notices are read.");
    },
  }),

  operation({
    ...MINE,
    name: "choose_my_ai",
    title: "Choose my AI service and model",
    description:
      "Chooses which AI service the person has connected with a key of their own, and which of its models, write suggestions for them. In this chat the model is chosen in the box below the text field.",
    permissions: ["ai.use"],
    http: { method: "PUT", path: "/my-account/ai" },
    marks: PLAIN,
    input: z.strictObject({
      service,
      model: z.string().max(200).optional().describe("The model's ID. Leave out to keep the one it has."),
    }),
    output: done,
    async run(ctx, { service: provider, model }) {
      const ai = ctx.studio.ai();
      const { name } = AI_PROVIDERS[provider];
      if (model !== undefined && !isModelId(model))
        throw new OperationError(
          422,
          "model_malformed",
          "Send a model ID such as the ones the service lists.",
        );
      const fixed = fixedModel(ai, provider);
      if (fixed && model !== undefined && model !== fixed)
        throw new OperationError(409, "model_fixed", `This server always uses ${fixed} of ${name}.`);
      if (!(await chooseAi(ai, ctx.session.member.id, provider, fixed ? undefined : model)))
        throw new OperationError(409, "not_connected", NOT_YOURS);
      return answer(
        ctx,
        model ? `${name} writes your suggestions with ${model}.` : `${name} writes your suggestions.`,
      );
    },
  }),

  operation({
    ...MINE,
    name: "remove_my_ai_key",
    title: "Remove my AI key",
    description:
      "Deletes the person's own key for an AI service from the Studio. If they shared it, the team cannot write with it any more either. Without any key, their own or the team's, this assistant cannot answer them.",
    http: { method: "DELETE", path: "/my-account/ai" },
    marks: { destructive: true, public: false },
    input: z.strictObject({ service }),
    output: done,
    async run(ctx, { service: provider }) {
      const { name } = AI_PROVIDERS[provider];
      if (!(await disconnectAi(ctx.studio.ai(), ctx.actor, provider)))
        throw new OperationError(404, "not_connected", `You have no key for ${name}.`);
      return answer(ctx, `Your key for ${name} is deleted.`);
    },
  }),
];
