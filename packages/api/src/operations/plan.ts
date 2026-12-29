import { addDays, parseDay, rangeOf } from "@studio/core/calendar/days";
import { CALENDAR_PERMISSIONS } from "@studio/core/calendar/access";
import { CALENDAR_EXTRAS } from "@studio/core/calendar/extras";
import { DOC_PERMISSION } from "@studio/core/docs/access";
import { rowDays } from "@studio/core/docs/table/days";
import { PLAN_KINDS, PLAN_PERMISSIONS } from "@studio/core/plan/access";
import { briefsOf, writeBrief } from "@studio/core/plan/brief-doc";
import {
  createIdea,
  deleteIdea,
  getIdea,
  IDEA_MESSAGES,
  listIdeas,
  updateIdea,
} from "@studio/core/plan/ideas";
import { plannedText } from "@studio/core/plan/periods";
import {
  createSkill,
  deleteSkill,
  getSkill,
  listSkills,
  SKILL_MESSAGES,
  SKILL_NAME_MAX,
  updateSkill,
} from "@studio/core/plan/skills";
import { inAppScope } from "@studio/core/rbac/authorize";
import { taskDays } from "@studio/core/work/list";
import { convertIdeaToBlog } from "@studio/github/blog/idea-blog";
import { CALENDAR_STATUSES, listCalendar } from "@studio/networks/publishing/calendar";
import { convertIdeaToSocial } from "@studio/networks/publishing/idea-social";
import { z } from "zod";
import {
  createdKey,
  idField,
  iso,
  operation,
  OperationError,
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
import { networkField, studioUrl } from "./social";
import { appField, requireApp } from "./studio";

/** Three months and a bit: what the calendar shows in one look, and small enough for one answer. */
const MAX_DAYS = 100;

const message = z.string().describe("What happened, in words for people.");
const revision = z.string().describe("Send this with the next change.");
const kind = z.enum(PLAN_KINDS).describe("For the blog, for social posts, or for both.");
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Write the day as 2027-01-31.")
  .describe("A day in the Studio's time zone, for example 2027-01-31.");
const plannedFor = z
  .string()
  .max(10)
  .nullable()
  .describe(
    "2027-03 for some time that month, 2027-03-14 for that day, null for no date yet. A month or day that has passed is refused.",
  );

const ideaFields = {
  text: z.string().max(2000).describe("The idea. Bold, italic, links, lists and quotes work in Markdown."),
  kind: kind.optional(),
  app: appField.nullable().optional().describe("The app it is for, or null for every app."),
  topics: z.array(z.string().max(40)).max(10).optional().describe("Topic tags."),
  plannedFor: plannedFor.optional(),
  writingSkillId: idField("the writing skill to draft it with")
    .nullable()
    .optional()
    .describe("The ID of the writing skill to draft it with, or null for none."),
};
const skillFields = {
  name: z.string().max(SKILL_NAME_MAX).describe("A short name, used once."),
  instructions: z
    .string()
    .max(8000)
    .describe("What a writer or an AI should follow: tone, structure, words."),
  kind: kind.optional(),
  app: appField.nullable().optional().describe("The app it is for, or null for every app."),
};
const changed = z.object({ id: z.uuid().describe("The item's ID."), revision, message });
const removed = z.object({ id: z.uuid().describe("The item's ID."), message });

async function idea(ctx: OperationContext, id: string) {
  const row = await getIdea(ctx.studio.db, ctx.session, id);
  if (!row) throw new OperationError(404, "not_found", IDEA_MESSAGES.notFound);
  return row;
}
async function skill(ctx: OperationContext, id: string) {
  const row = await getSkill(ctx.studio.db, ctx.session, id);
  if (!row) throw new OperationError(404, "not_found", SKILL_MESSAGES.notFound);
  return row;
}

export const planOperations: readonly Operation[] = [
  operation({
    name: "list_calendar",
    title: "List the calendar",
    description: `Blog and social posts with a day, in time order: scheduled, waiting, published and failed ones. Drafts have no day. At most ${MAX_DAYS} days at once.`,
    area: "plan",
    scope: "read",
    permissions: CALENDAR_PERMISSIONS,
    http: { method: "GET", path: "/calendar" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      from: day.describe("The first day, in the Studio's time zone, for example 2027-01-01."),
      to: day.describe("The last day, included."),
      app: appField.optional().describe("Only this app."),
      network: networkField.optional().describe("Only social posts to this network."),
      status: z.enum(CALENDAR_STATUSES).optional().describe("Only posts in this state."),
      also: z
        .array(z.enum(CALENDAR_EXTRAS))
        .max(CALENDAR_EXTRAS.length)
        .optional()
        .describe(
          "What to add to the posts. rows: the rows of tables in Docs that show in the Calendar. At most 1,000 of them. They need the scope docs, and a filter leaves them out. tasks: the tasks of projects on the day they are due, at most 1,000. A filter for a network or a state leaves them out.",
        ),
      ...pageInput,
    }),
    output: z.object({
      items: z
        .array(
          z.object({
            kind: z
              .enum(["blog", "social", "row", "task"])
              .describe("A blog post, a social post, or with also a row of a table or a task."),
            id: z.uuid().describe("The ID of the post, the row or the task."),
            title: z.string().describe("The title, or the start of the social post's text."),
            day: z.string().describe("The day in the Studio's time zone."),
            time: z.string().nullable().describe("The time of day there. null: a day without a time."),
            at: time,
            status: z
              .enum(CALENDAR_STATUSES)
              .nullable()
              .describe("Its state on the calendar. null: a row or a task."),
            statusLabel: z.string().nullable().describe("The state in the Studio's words."),
            apps: z.array(z.string()).describe("The apps it belongs to."),
            networks: z.array(networkField).describe("The networks of a social post."),
            table: z
              .object({
                id: z.uuid().describe("The table's ID."),
                title: z.string().describe("Its name."),
              })
              .optional()
              .describe("The table a row is from."),
            project: z
              .object({ id: z.uuid().describe("Its ID."), name: z.string().describe("Its name.") })
              .optional()
              .describe("The project a task belongs to."),
            person: z.string().nullable().optional().describe("Who does a task. null: nobody yet."),
            done: z.boolean().optional().describe("true: a task that is done."),
          }),
        )
        .describe("What stands on these days, for this page."),
      ...pageOutput,
    }),
    async run(ctx, input) {
      const from = parseDay(input.from);
      const to = parseDay(input.to);
      if (!from || !to || to < from || to > addDays(from, MAX_DAYS - 1))
        throw new OperationError(400, "bad_range", `Give a first and a last day, at most ${MAX_DAYS} days.`);
      if (input.app) await requireApp(ctx, input.app);
      const zone = ctx.studio.timeZone;
      const items = await listCalendar(await ctx.studio.publishing(), ctx.session, {
        ...rangeOf([from, to], zone),
        zone,
        app: input.app ?? null,
        network: input.network ?? null,
        status: input.status ?? null,
      });
      const posts = items.map((i) => ({
        kind: i.kind,
        id: i.id,
        title: i.title.slice(0, 200),
        day: i.day,
        time: i.time,
        at: iso(i.at),
        status: i.status,
        statusLabel: i.statusLabel,
        // An account can belong to several apps; a member limited to some of them does not see the others' names.
        apps: i.apps.filter((slug) => inAppScope(ctx.session, slug)),
        networks: i.networks,
      }));
      const filtered = input.app || input.network || input.status;
      const { rows } =
        input.also?.includes("rows") && !filtered
          ? await rowDays(ctx.studio.db, ctx.session, { from, to })
          : { rows: [] };
      const { tasks } =
        input.also?.includes("tasks") && !input.network && !input.status
          ? await taskDays(ctx.studio.db, ctx.session, { from, to, app: input.app ?? null })
          : { tasks: [] };
      /** What has a day, and nothing else of a post. */
      const onDay = (day: string) => ({
        day,
        time: null,
        at: iso(rangeOf([day], zone).from),
        status: null,
        statusLabel: null,
        apps: [],
        networks: [],
      });
      const all = [
        ...posts,
        ...rows.map(({ id, title, day, table }) => ({
          kind: "row" as const,
          id,
          title,
          ...onDay(day),
          table,
        })),
        ...tasks.map(({ id, name, day, project, person, done }) => ({
          kind: "task" as const,
          id,
          title: name,
          ...onDay(day),
          project,
          person,
          done,
        })),
      ];
      return pageOf(all, (i) => `${i.at}|${i.kind}|${i.id}`, input, "oldest");
    },
  }),

  operation({
    name: "list_ideas",
    title: "List ideas",
    description: "The ideas of the content plan with their full text, newest first.",
    area: "plan",
    scope: "read",
    permissions: PLAN_PERMISSIONS,
    http: { method: "GET", path: "/ideas" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      app: appField.optional().describe("Only ideas for this app."),
      topic: z.string().max(40).optional().describe("Only ideas with this topic tag."),
      kind: z.enum(["blog", "social"]).optional().describe("Only ideas for the blog, or for social posts."),
      ...pageInput,
    }),
    output: z.object({
      items: z
        .array(
          z.object({
            id: z.uuid().describe("The idea's ID."),
            text: z.string().describe("The idea, in Markdown."),
            kind,
            app: z.string().nullable().describe("The app it is for. null: every app."),
            topics: z.array(z.string()).describe("Topic tags."),
            plannedFor: z.string().nullable().describe("A month (2027-03), a day (2027-03-14) or null."),
            writingSkillId: z.string().nullable().describe("The writing skill to draft it with."),
            autopilot: z
              .boolean()
              .nullable()
              .describe("Whether Autopilot writes from it. null: what holds for its app."),
            postId: z.string().nullable().describe("The blog post made from it."),
            socialPostId: z.string().nullable().describe("The social post made from it."),
            briefId: z
              .string()
              .nullable()
              .describe("The doc with its brief, for get_doc. Needs the scope for docs, null without it."),
            createdAt: time,
            revision,
          }),
        )
        .describe("The ideas of this page."),
      ...pageOutput,
    }),
    async run(ctx, input) {
      if (input.app) await requireApp(ctx, input.app);
      const rows = await listIdeas(ctx.studio.db, ctx.session, {
        app: input.app ?? null,
        topic: input.topic ?? null,
        kind: input.kind ?? null,
      });
      const page = pageOf(rows, createdKey, input);
      const briefs = await briefsOf(ctx.studio.db, ctx.session, page.items);
      return {
        items: page.items.map((row) => ({
          id: row.id,
          text: row.text,
          kind: row.kind,
          app: row.appSlug,
          topics: row.topics,
          plannedFor: plannedText(row),
          writingSkillId: row.skillId,
          autopilot: row.autopilot,
          postId: row.postId,
          socialPostId: row.socialPostId,
          briefId: briefs.get(row.id)?.id ?? null,
          createdAt: iso(row.createdAt),
          revision: revisionOf(row),
        })),
        nextCursor: page.nextCursor,
      };
    },
  }),

  operation({
    name: "create_idea",
    title: "Save an idea",
    description:
      "Adds an idea to the content plan. It is for the blog and social posts unless you say otherwise.",
    area: "plan",
    scope: "write",
    permissions: PLAN_PERMISSIONS,
    http: { method: "POST", path: "/ideas" },
    marks: { destructive: false, public: false },
    input: z.strictObject(ideaFields),
    output: changed,
    async run(ctx, input) {
      const { id } = unwrap(
        await createIdea(
          ctx.studio.db,
          ctx.session,
          {
            text: input.text,
            kind: input.kind,
            appSlug: input.app ?? null,
            topics: input.topics ?? [],
            plannedFor: input.plannedFor ?? null,
            skillId: input.writingSkillId ?? null,
          },
          { ip: ctx.actor.ip, timeZone: ctx.studio.timeZone },
        ),
      );
      return { id, revision: revisionOf(await idea(ctx, id)), message: "Saved in the content plan." };
    },
  }),

  operation({
    name: "update_idea",
    title: "Change an idea",
    description: "Changes the given fields of an idea and leaves the others.",
    area: "plan",
    scope: "write",
    permissions: PLAN_PERMISSIONS,
    http: { method: "PATCH", path: "/ideas/{id}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({
      id: idField("the idea"),
      revision: revisionField,
      ...ideaFields,
      text: ideaFields.text.optional(),
    }),
    output: changed,
    async run(ctx, input) {
      requireRevision(await idea(ctx, input.id), input.revision);
      unwrap(
        await updateIdea(
          ctx.studio.db,
          ctx.session,
          input.id,
          {
            ...(input.text === undefined ? {} : { text: input.text }),
            ...(input.kind === undefined ? {} : { kind: input.kind }),
            ...(input.app === undefined ? {} : { appSlug: input.app }),
            ...(input.topics === undefined ? {} : { topics: input.topics }),
            ...(input.plannedFor === undefined ? {} : { plannedFor: input.plannedFor }),
            ...(input.writingSkillId === undefined ? {} : { skillId: input.writingSkillId }),
          },
          { ip: ctx.actor.ip, timeZone: ctx.studio.timeZone },
        ),
      );
      return { id: input.id, revision: revisionOf(await idea(ctx, input.id)), message: "Idea changed." };
    },
  }),

  operation({
    name: "delete_idea",
    title: "Delete an idea",
    description: "Deletes an idea for good. Posts made from it stay.",
    area: "plan",
    scope: "write",
    permissions: PLAN_PERMISSIONS,
    http: { method: "DELETE", path: "/ideas/{id}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({ id: idField("the idea") }),
    output: removed,
    async run(ctx, input) {
      unwrap(await deleteIdea(ctx.studio.db, ctx.session, input.id, { ip: ctx.actor.ip }));
      return { id: input.id, message: "Idea deleted." };
    },
  }),

  operation({
    name: "idea_to_blog_draft",
    title: "Turn an idea into a blog draft",
    description:
      "Makes a hidden blog post from an idea that has an app, with your title and text or with the idea's own. An idea that already has a post answers with that one and changes nothing.",
    area: "plan",
    scope: "write",
    permissions: ["blog.write"],
    http: { method: "POST", path: "/ideas/{id}/to-post" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      id: idField("the idea"),
      draft: z
        .strictObject({
          title: z.string().min(1).max(120).describe("The post's title."),
          description: z.string().max(1000).describe("One or two sentences for search results and lists."),
          body: z.string().max(200_000).describe("The text, in Markdown."),
        })
        .optional()
        .describe("The written post. Without it the idea's own text becomes the first draft."),
    }),
    output: z.object({
      postId: z.uuid().describe("The blog post's ID."),
      alreadyThere: z.boolean().describe("The idea had a post before this call."),
      studioUrl: z.string().describe("Where a person opens it in the Studio."),
      message,
    }),
    async run(ctx, input) {
      const { db, timeZone } = ctx.studio;
      const made = unwrap(
        await convertIdeaToBlog({ db, timeZone }, ctx.session, ctx.actor, input.id, input.draft),
      );
      return {
        postId: made.id,
        alreadyThere: made.existing,
        studioUrl: studioUrl(ctx, `/posts/${made.id}`),
        message: made.existing
          ? "This idea already has a blog post. Nothing was changed."
          : "Saved as a hidden blog post. It is not on the site.",
      };
    },
  }),

  operation({
    name: "idea_to_social_draft",
    title: "Turn an idea into a social draft",
    description:
      "Makes a draft social post from an idea, with your text and accounts or with the idea's own text. An idea that already has one answers with that one and changes nothing. Nothing is sent.",
    area: "plan",
    scope: "write",
    permissions: ["social.draft"],
    http: { method: "POST", path: "/ideas/{id}/to-social-post" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      id: idField("the idea"),
      draft: z
        .strictObject({
          text: z.string().min(1).max(70_000).describe("The post's text."),
          accountIds: z
            .array(z.uuid())
            .max(50)
            .describe("The accounts to post to, from list_social_accounts."),
        })
        .optional()
        .describe("The written post. Without it the idea's own text is used, without accounts."),
    }),
    output: z.object({
      socialPostId: z.uuid().describe("The social post's ID."),
      alreadyThere: z.boolean().describe("The idea had a social post before this call."),
      studioUrl: z.string().describe("Where a person opens it in the Studio."),
      message,
    }),
    async run(ctx, input) {
      const made = unwrap(
        await convertIdeaToSocial(await ctx.studio.publishing(), ctx.session, input.id, {
          ip: ctx.actor.ip,
          ...(input.draft ? { draft: input.draft } : {}),
        }),
      );
      return {
        socialPostId: made.id,
        alreadyThere: made.existing,
        studioUrl: studioUrl(ctx, `/compose?post=${made.id}`),
        message: made.existing
          ? "This idea already has a social post. Nothing was changed."
          : "Saved as a draft. Nothing is sent.",
      };
    },
  }),

  operation({
    name: "write_idea_brief",
    title: "Write the brief of an idea",
    description:
      "Makes a doc for an idea from the template for briefs, with the words of the idea on top. An idea that already has one answers with that one and changes nothing. add_to_doc and update_doc fill it.",
    area: "docs",
    scope: "write",
    data: "docs",
    permissions: [DOC_PERMISSION],
    http: { method: "POST", path: "/ideas/{id}/brief" },
    marks: { destructive: false, public: false },
    input: z.strictObject({ id: idField("the idea") }),
    output: z.object({
      docId: z.uuid().describe("The doc's ID."),
      alreadyThere: z.boolean().describe("The idea had a brief before this call."),
      studioUrl: z.string().describe("Where a person opens it in the Studio."),
      message,
    }),
    async run(ctx, { id }) {
      const made = unwrap(
        await writeBrief(ctx.studio.db, ctx.session, id, { ip: ctx.actor.ip, now: ctx.studio.now() }),
      );
      return {
        docId: made.id,
        alreadyThere: made.existing,
        studioUrl: studioUrl(ctx, `/docs/${made.id}`),
        message: made.existing
          ? "This idea already has a brief. Nothing was changed."
          : "The brief is a doc now, and the team can open it.",
      };
    },
  }),

  operation({
    name: "list_writing_skills",
    title: "List writing skills",
    description:
      "The writing skills with their instructions, oldest first. Follow the one that fits before you write for an app.",
    area: "plan",
    scope: "read",
    permissions: PLAN_PERMISSIONS,
    http: { method: "GET", path: "/writing-skills" },
    marks: { destructive: false, public: false },
    input: z.strictObject({
      app: appField.optional().describe("Only skills for this app and those for every app."),
      ...pageInput,
    }),
    output: z.object({
      items: z
        .array(
          z.object({
            id: z.uuid().describe("The skill's ID."),
            name: z.string().describe("Its name."),
            instructions: z.string().describe("What to follow."),
            kind,
            app: z.string().nullable().describe("The app it is for. null: every app."),
            createdAt: time,
            revision,
          }),
        )
        .describe("The skills of this page."),
      ...pageOutput,
    }),
    async run(ctx, input) {
      const { app } = input;
      if (app) await requireApp(ctx, app);
      const rows = await listSkills(ctx.studio.db, ctx.session);
      const page = pageOf(
        app ? rows.filter((r) => r.appSlug === null || r.appSlug === app) : rows,
        createdKey,
        input,
        "oldest",
      );
      return {
        items: page.items.map((row) => ({
          id: row.id,
          name: row.name,
          instructions: row.instructions,
          kind: row.kind,
          app: row.appSlug,
          createdAt: iso(row.createdAt),
          revision: revisionOf(row),
        })),
        nextCursor: page.nextCursor,
      };
    },
  }),

  operation({
    name: "create_writing_skill",
    title: "Add a writing skill",
    description: "Saves instructions for writing posts, for the blog, social posts or both.",
    area: "plan",
    scope: "write",
    permissions: PLAN_PERMISSIONS,
    http: { method: "POST", path: "/writing-skills" },
    marks: { destructive: false, public: false },
    input: z.strictObject(skillFields),
    output: changed,
    async run(ctx, input) {
      const { id } = unwrap(
        await createSkill(
          ctx.studio.db,
          ctx.session,
          {
            name: input.name,
            instructions: input.instructions,
            kind: input.kind ?? "both",
            appSlug: input.app ?? null,
          },
          { ip: ctx.actor.ip },
        ),
      );
      return { id, revision: revisionOf(await skill(ctx, id)), message: "Writing skill saved." };
    },
  }),

  operation({
    name: "update_writing_skill",
    title: "Change a writing skill",
    description: "Changes the given fields of a writing skill and leaves the others.",
    area: "plan",
    scope: "write",
    permissions: PLAN_PERMISSIONS,
    http: { method: "PATCH", path: "/writing-skills/{id}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({
      id: idField("the writing skill"),
      revision: revisionField,
      ...skillFields,
      name: skillFields.name.optional(),
      instructions: skillFields.instructions.optional(),
    }),
    output: changed,
    async run(ctx, input) {
      requireRevision(await skill(ctx, input.id), input.revision);
      unwrap(
        await updateSkill(
          ctx.studio.db,
          ctx.session,
          input.id,
          {
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.instructions === undefined ? {} : { instructions: input.instructions }),
            ...(input.kind === undefined ? {} : { kind: input.kind }),
            ...(input.app === undefined ? {} : { appSlug: input.app }),
          },
          { ip: ctx.actor.ip },
        ),
      );
      return {
        id: input.id,
        revision: revisionOf(await skill(ctx, input.id)),
        message: "Writing skill changed.",
      };
    },
  }),

  operation({
    name: "delete_writing_skill",
    title: "Delete a writing skill",
    description: "Deletes a writing skill for good. Ideas that used it stay, without a skill.",
    area: "plan",
    scope: "write",
    permissions: PLAN_PERMISSIONS,
    http: { method: "DELETE", path: "/writing-skills/{id}" },
    marks: { destructive: true, public: false },
    input: z.strictObject({ id: idField("the writing skill") }),
    output: removed,
    async run(ctx, input) {
      unwrap(await deleteSkill(ctx.studio.db, ctx.session, input.id, { ip: ctx.actor.ip }));
      return { id: input.id, message: "Writing skill deleted." };
    },
  }),
];
