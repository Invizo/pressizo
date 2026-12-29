import { getSiteProfile } from "@studio/core/site/store";
import { actorName } from "@studio/core/activity/actor";
import { describeAction, describeVia } from "@studio/core/activity/labels";
import { activityBefore, parseActivityParams } from "@studio/core/activity/query";
import { knownApps } from "@studio/core/apps/lock";
import { addApp, APP_NAME_MAX, renameApp, type AddAppResult } from "@studio/core/apps/add";
import { removeApp } from "@studio/core/apps/remove";
import { setAppSwitch } from "@studio/core/apps/switches";
import { TERM_KINDS } from "@studio/core/apps/term-kinds";
import { addTerm, appTermsOf, removeTerm, renameTerm, type TermResult } from "@studio/core/apps/terms";
import type { Db } from "@studio/core/db/client";
import { apps, roles } from "@studio/core/db/schema";
import type { GuardSession } from "@studio/core/rbac/authorize";
import { inAppScope } from "@studio/core/rbac/authorize";
import { scopeCondition } from "@studio/core/rbac/scope";
import { TOOL_ACCESS } from "@studio/core/tools/access";
import type { ToolCaller } from "@studio/core/tools/guard";
import { SCOPE_TEXT, TOOL_SCOPES, type ToolScope } from "@studio/core/tools/scopes";
import { attentionList } from "@studio/networks/analytics/attention";
import { engagementFor } from "@studio/networks/analytics/engagement";
import { publishingNumbers } from "@studio/networks/analytics/numbers";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  idField,
  iso,
  isoOrNull,
  notFound,
  operation,
  OperationError,
  pageInput,
  pageOutput,
  time,
  type Operation,
  type OperationContext,
} from "../operation";
import { badCursor } from "./keyset";

/** The Studio itself: who is calling, what waits for them, numbers, activity and the switches per app. */

const APP = "That app";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const appField = z
  .string()
  .min(1)
  .max(63)
  .describe("The app's short name (slug), as studio_info lists it.");

/** An app of this Studio that the tool reaches. The same answer for one that is not there and one it may not see. */
export async function requireApp(ctx: OperationContext, slug: string): Promise<void> {
  if (inAppScope(ctx.session, slug)) {
    if ((await knownApps(ctx.studio.db, [slug])).length > 0) return;
  }
  throw notFound(APP);
}

/**
 * The member's own rights, for reading only. A tool without the publish scope loses the right to approve, and the
 * lists on Home are made from exactly that right; what waits for the member is still theirs to see.
 */
async function asReader(db: Db, session: GuardSession): Promise<GuardSession> {
  const [role] = await db
    .select({ permissions: roles.permissions })
    .from(roles)
    .where(eq(roles.id, session.role.id));
  return { ...session, role: { ...session.role, permissions: role?.permissions ?? [] } };
}

/** Only the member gives a tool more, so the tool gets words for them instead of a way to do it. */
function howToAllow({ credential }: ToolCaller, notAllowed: readonly ToolScope[]): string | null {
  if (notAllowed.length === 0) return null;
  const boxes = notAllowed.map((scope) => `"${SCOPE_TEXT[scope].label}"`).join(" or ");
  if (credential.kind === "token")
    return `An access token cannot get more. In the Studio, open API & MCP, create a new one with ${boxes}, and use it here.`;
  return credential.connection
    ? `In the Studio, open API & MCP, press Change next to the connection, choose ${boxes} and save. Then start a new chat here.`
    : `Sign in to the Studio again from this program and choose ${boxes} on the page that asks. Then start a new chat here.`;
}

const studioInfo = operation({
  name: "studio_info",
  title: "Who am I and what may I do",
  description:
    "The member this tool acts for, what the tool may do, the apps it reaches and the workspace time zone. Call it first: other calls need an app's short name and times in this time zone.",
  area: "studio",
  scope: "read",
  permissions: null,
  http: { method: "GET", path: "/me" },
  marks: { destructive: false, public: false },
  input: z.strictObject({}),
  output: z.object({
    member: z.object({
      name: z.string().describe("The member's name."),
      email: z.string().describe("The member's email address."),
      role: z.string().describe("The member's role in the Studio."),
    }),
    tool: z.object({
      name: z.string().describe("The name of the access token or connected app."),
      scopes: z.array(z.enum(TOOL_SCOPES)).describe("What the member allowed this tool to do."),
      notAllowed: z
        .array(z.enum(TOOL_SCOPES))
        .describe(
          "What this tool was not given, so its tools are missing from your list. docs: the docs and tables of the team. publish: whatever the public sees.",
        ),
      howToAllow: z
        .string()
        .nullable()
        .describe("What to tell the member when they want something that is not allowed. null: nothing is."),
    }),
    settings: z.object({
      access: z.enum(TOOL_ACCESS).describe("Who may connect tools in this Studio."),
      readOnly: z.boolean().describe("true: tools may only read, whatever their scopes are."),
      publishing: z.boolean().describe("false: tools cannot change what the public sees."),
    }),
    apps: z.array(
      z.object({
        slug: z.string().describe("The short name that other calls ask for."),
        name: z.string().describe("The app's name."),
        blog: z.boolean().describe("Whether the blog is on for this app."),
        social: z.boolean().describe("Whether social posting is on for this app."),
        authors: z.boolean().describe("Whether websites get the author's name with a post."),
      }),
    ),
    site: z
      .object({
        url: z
          .string()
          .describe(
            "The address of the site the blog posts go to. Empty: posts are kept in the Studio only.",
          ),
        descriptionRequired: z.boolean().describe("Whether a blog post needs a description."),
        descriptionMax: z
          .number()
          .nullable()
          .describe("The longest description the site allows. null: no limit."),
      })
      .nullable()
      .describe("null: the site is not set up, so no blog post can be saved to it."),
    timeZone: z.string().describe("The time zone that local times are read in."),
    now: time,
    studioUrl: z.string().describe("The address of this Studio."),
  }),
  async run({ caller, session, studio }) {
    const rows = await studio.db
      .select({
        slug: apps.slug,
        name: apps.name,
        blog: apps.blogEnabled,
        social: apps.socialEnabled,
        authors: apps.showAuthors,
      })
      .from(apps)
      .where(and(eq(apps.inSite, true), scopeCondition(session, apps.slug)))
      .orderBy(asc(apps.name));
    const site = await getSiteProfile(studio.db);
    const { scopes } = caller.credential;
    const notAllowed = TOOL_SCOPES.filter((scope) => !scopes.includes(scope));
    return {
      member: { name: session.member.name, email: session.member.email, role: session.role.name },
      tool: { name: caller.credential.name, scopes, notAllowed, howToAllow: howToAllow(caller, notAllowed) },
      settings: caller.settings,
      apps: rows,
      site: site && {
        url: site.siteUrl,
        descriptionRequired: site.description.required,
        descriptionMax: site.description.max,
      },
      timeZone: studio.timeZone,
      now: iso(studio.now()),
      studioUrl: studio.appUrl,
    };
  },
});

const needsAttention = operation({
  name: "needs_attention",
  title: "What needs attention",
  description:
    "What the member has to deal with, the same list as on Home: posts waiting for approval, failures, failing backups, website keys that end soon or are over their limit, accounts to reconnect, posts sent back, and what goes out in the next 24 hours. When nothing waits, `next` holds what is scheduled next.",
  area: "studio",
  scope: "read",
  permissions: null,
  http: { method: "GET", path: "/attention" },
  marks: { destructive: false, public: false },
  input: z.strictObject({}),
  output: z.object({
    items: z.array(
      z.object({
        kind: z
          .enum([
            "approval",
            "failed",
            "backup",
            "website_busy",
            "website_ends",
            "website_paused",
            "queue_paused",
            "reconnect",
            "sent_back",
            "due",
          ])
          .describe("Why it is on the list."),
        id: z
          .string()
          .describe("The ID of the post, account or website key, or `backup`, `website` or `queues`."),
        title: z.string().describe("The post's title or first words, or the account's name."),
        detail: z.string().describe("Who, where and why, in one line."),
        link: z.string().describe("Where the member deals with it in the Studio."),
        at: time.nullable(),
      }),
    ),
    next: z.array(
      z.object({
        kind: z.enum(["blog", "social"]).describe("A blog post or a social post."),
        id: z.string().describe("The post's ID."),
        title: z.string().describe("The post's title or first words."),
        at: time,
      }),
    ),
  }),
  async run(ctx) {
    const { items, next } = await attentionList(
      await ctx.studio.publishing(),
      await asReader(ctx.studio.db, ctx.session),
      { zone: ctx.studio.timeZone },
    );
    return {
      items: items.map((i) => ({
        kind: i.kind,
        id: i.id,
        title: i.title,
        detail: i.detail,
        link: new URL(i.href, ctx.studio.appUrl).href,
        at: isoOrNull(i.at),
      })),
      next: next.map((n) => ({ kind: n.kind, id: n.id, title: n.title, at: iso(n.at) })),
    };
  },
});

const figures = z.object({
  blogVisible: z.number().int().describe("Blog posts made visible."),
  socialPublished: z.number().int().describe("Social posts published, one per account."),
  failed: z.number().int().describe("Blog and social posts that failed."),
  scheduled: z.number().int().describe("Planned to go out in the days ahead."),
});
const channel = z.object({
  published: z.number().int().describe("Posts published."),
  failed: z.number().int().describe("Posts that failed."),
  scheduled: z.number().int().describe("Posts planned in the days ahead."),
});

const getNumbers = operation({
  name: "get_numbers",
  title: "Publishing numbers",
  description:
    "How much was published, failed and planned in the last 7, 30 or 90 days, next to the period before, in total, per app and per network, and how the social posts did. A number a network does not give is null.",
  area: "studio",
  scope: "read",
  permissions: ["workspace.analytics"],
  http: { method: "GET", path: "/numbers" },
  marks: { destructive: false, public: false },
  input: z.strictObject({
    days: z.coerce
      .number()
      .pipe(z.literal([7, 30, 90]))
      .default(30)
      .describe("The period: 7, 30 or 90 days."),
    app: appField.optional().describe("Only this app. Leave it out for all."),
  }),
  output: z.object({
    from: time,
    to: time,
    current: figures.describe("This period."),
    previous: figures.describe("The period of the same length before it."),
    byApp: z.array(
      z.object({
        app: z.string().describe("The app's short name."),
        name: z.string().describe("The app's name."),
        current: figures,
        previous: figures,
      }),
    ),
    byNetwork: z.array(
      z.object({
        channel: z.string().describe("blog, or the network."),
        name: z.string().describe("Its name."),
        current: channel,
        previous: channel,
      }),
    ),
    engagement: z.array(
      z.object({
        network: z.string().describe("The network."),
        posts: z.number().int().describe("Published posts in the period."),
        withReadings: z.number().int().describe("Posts with at least one reading so far."),
        impressions: z
          .number()
          .nullable()
          .describe("null: the network does not give it, or there is no reading."),
        engagement: z.number().nullable().describe("null: there is no reading yet."),
      }),
    ),
  }),
  async run(ctx, { days, app }) {
    if (app !== undefined) await requireApp(ctx, app);
    const deps = await ctx.studio.publishing();
    const options = { days, app: app ?? null };
    const [numbers, engagement] = await Promise.all([
      publishingNumbers(deps, ctx.session, options),
      engagementFor(deps, ctx.session, options),
    ]);
    return {
      from: iso(numbers.from),
      to: iso(numbers.to),
      current: numbers.current,
      previous: numbers.previous,
      byApp: numbers.byApp,
      byNetwork: numbers.byNetwork,
      engagement: engagement.byNetwork.map((n) => ({
        network: n.network,
        posts: n.posts,
        withReadings: n.withReadings,
        impressions: n.impressions,
        engagement: n.engagement,
      })),
    };
  },
});

/** The number of the last entry seen, as a cursor that gives nothing away about its form. */
const cursorOf = (id: number): string => Buffer.from(String(id), "utf8").toString("base64url");
function entryBefore(cursor: string | undefined): number | null {
  if (cursor === undefined) return null;
  const text = Buffer.from(cursor, "base64url").toString("utf8");
  if (!/^[1-9]\d{0,14}$/.test(text)) throw badCursor();
  return Number(text);
}

const dayField = (what: string) =>
  z
    .string()
    .regex(DAY, "Write the day as 2027-01-31.")
    .optional()
    .describe(`${what}, as 2027-01-31 in the workspace time zone.`);

const listActivity = operation({
  name: "list_activity",
  title: "Activity log",
  description:
    "Who did what in the Studio, newest first. Entries of connected tools name the tool. Members who are limited to some apps see only entries of those apps.",
  area: "studio",
  scope: "read",
  permissions: ["workspace.activity"],
  http: { method: "GET", path: "/activity" },
  marks: { destructive: false, public: false },
  input: z.strictObject({
    ...pageInput,
    app: appField.optional().describe("Only entries of this app."),
    action: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,80}$/, "Use an action code from an earlier entry.")
      .optional()
      .describe("Only this action code, such as post.made_visible."),
    memberId: z.uuid().optional().describe("Only entries of this member."),
    from: dayField("The first day"),
    to: dayField("The last day"),
  }),
  output: z.object({
    entries: z.array(
      z.object({
        at: time,
        member: z
          .string()
          .describe(
            "Who did it: a member, The Studio for its own work, or Someone not signed in for a request without a session.",
          ),
        memberId: z.string().nullable().describe("The member's ID."),
        action: z.string().describe("The action code."),
        text: z.string().describe("The action in words."),
        target: z.string().nullable().describe("What it was done to."),
        targetId: z.string().nullable().describe("The ID of what it was done to."),
        app: z.string().nullable().describe("The app it belongs to."),
        tool: z.string().nullable().describe("The connected tool it came through."),
      }),
    ),
    ...pageOutput,
  }),
  async run(ctx, { limit, cursor, app, ...asked }) {
    if (app !== undefined) await requireApp(ctx, app);
    const before = entryBefore(cursor);
    const given: Record<string, string | undefined> = {
      app,
      action: asked.action,
      member: asked.memberId,
      from: asked.from,
      to: asked.to,
    };
    const { filter } = parseActivityParams({ get: (name) => given[name] ?? null });
    for (const day of ["from", "to"] as const)
      if (asked[day] !== undefined && filter[day] === undefined)
        throw new OperationError(400, "invalid_input", "That is not a real day.", {
          problems: [{ field: day, message: "Write a real day as 2027-01-31." }],
        });
    const rows = await activityBefore(
      ctx.studio.db,
      ctx.session,
      filter,
      before,
      limit + 1,
      ctx.studio.timeZone,
    );
    const page = rows.slice(0, limit);
    return {
      entries: page.map((row) => ({
        at: iso(row.at),
        member: actorName(row),
        memberId: row.memberId,
        action: row.action,
        text: describeAction(row.action, row.details),
        target: row.targetLabel,
        targetId: row.targetId,
        app: row.appSlug,
        tool: describeVia(row.details),
      })),
      nextCursor: rows.length > limit ? cursorOf(page.at(-1)!.id) : null,
    };
  },
});

const SWITCH_CODES = { 400: "invalid_input", 404: "not_found", 409: "not_on_site" } as const;

const switchApp = operation({
  name: "switch_app",
  title: "Switch the blog or social posting on or off for an app",
  description:
    "Turns the blog, social posting or the names of authors on or off for one app in the Studio. Posts that are already on the site stay there.",
  area: "studio",
  scope: "write",
  permissions: ["workspace.apps"],
  http: { method: "PATCH", path: "/apps/{slug}" },
  marks: { destructive: false, public: false },
  input: z.strictObject({
    slug: appField,
    blog: z.boolean().optional().describe("true turns the blog on for this app, false turns it off."),
    social: z.boolean().optional().describe("true turns social posting on for this app, false turns it off."),
    authors: z.boolean().optional().describe("true gives websites the author's name with a post."),
  }),
  output: z.object({
    slug: z.string().describe("The app's short name."),
    blog: z.boolean().describe("Whether the blog is on now."),
    social: z.boolean().describe("Whether social posting is on now."),
    authors: z.boolean().describe("Whether websites get the author's name now."),
  }),
  async run(ctx, { slug, blog, social, authors }) {
    await requireApp(ctx, slug);
    const result = await setAppSwitch(ctx.studio.db, ctx.actor, slug, {
      ...(blog === undefined ? {} : { blog }),
      ...(social === undefined ? {} : { social }),
      ...(authors === undefined ? {} : { authors }),
    });
    if (!result.ok) throw new OperationError(result.status, SWITCH_CODES[result.status], result.message);
    return {
      slug,
      blog: result.blogEnabled,
      social: result.socialEnabled,
      authors: result.showAuthors,
    };
  },
});

const appNameField = z.string().min(1).max(APP_NAME_MAX).describe("The name people see.");
const appOutput = z.object({
  slug: z.string().describe("The app's short name, which other calls ask for."),
  message: z.string().describe("What happened, in words for people."),
  link: z.string().describe("The page in the Studio."),
});
const appsPage = (ctx: OperationContext) => new URL("/integrations", ctx.studio.appUrl).href;
const appOf = (result: AddAppResult) => {
  if (!result.ok) throw new OperationError(result.status, result.code, result.message);
  return result;
};
/** Only the assistant has these: which apps there are decides what every member and tool can reach. */
const APPS = {
  area: "studio",
  scope: "write",
  only: "assistant",
  permissions: ["workspace.apps"],
  marks: { destructive: false, public: false },
} as const;

const createApp = operation({
  ...APPS,
  name: "add_app",
  title: "Add an app",
  description:
    "Adds an app or website to write for, with its blog on. Only while posts are kept in the Studio: with GitHub the apps come from the repository.",
  http: { method: "POST", path: "/apps" },
  input: z.strictObject({ name: appNameField }),
  output: appOutput,
  async run(ctx, input) {
    // Someone limited to some apps could not open the one they add.
    if (ctx.session.member.appScope !== null)
      throw new OperationError(
        403,
        "forbidden",
        "You work on some apps only, so you cannot add another one. Ask an Owner.",
      );
    const { slug, name } = appOf(await addApp(ctx.studio.db, ctx.actor, input.name));
    return { slug, link: appsPage(ctx), message: `${name} is added.` };
  },
});

const changeAppName = operation({
  ...APPS,
  name: "rename_app",
  title: "Rename an app",
  description: "Gives an app another name. Its short name stays, because websites and files use it.",
  http: { method: "PUT", path: "/apps/{slug}/name" },
  input: z.strictObject({ slug: appField, name: appNameField }),
  output: appOutput,
  async run(ctx, input) {
    await requireApp(ctx, input.slug);
    const { slug, name } = appOf(await renameApp(ctx.studio.db, ctx.actor, input.slug, input.name));
    return { slug, link: appsPage(ctx), message: `The app is called ${name}.` };
  },
});

const takeAppOut = operation({
  ...APPS,
  name: "remove_app",
  title: "Remove an app",
  description:
    "Takes an app out of the Studio that holds nothing any more. With posts, files, ideas, accounts or keys it is refused, and the answer says what is left.",
  http: { method: "DELETE", path: "/apps/{slug}" },
  marks: { destructive: true, public: false },
  input: z.strictObject({ slug: appField }),
  output: appOutput,
  async run(ctx, { slug }) {
    await requireApp(ctx, slug);
    const result = await removeApp(ctx.studio.db, ctx.actor, slug, ctx.studio.now());
    if (!result.ok)
      throw new OperationError(result.status, result.code, result.message, {
        problems: result.holds?.map((h) => ({ message: `${h.count} ${h.kind}` })) ?? [],
      });
    return { slug, link: appsPage(ctx), message: `${result.name} is removed.` };
  },
});

const TERM_CODES = {
  not_found: "not_found",
  taken: "already_exists",
  name: "invalid_input",
  kind: "invalid_input",
} as const;

const term = z.object({
  id: z.string().describe("The ID to rename or remove it with."),
  kind: z.enum(TERM_KINDS).describe("category or tag."),
  name: z.string().describe("The name, as a post would show it."),
});
const termName = z
  .string()
  .min(1)
  .max(200)
  .describe(
    "The name. At most 40 characters and no comma. The same name in other capitals counts as the same.",
  );

function termOf(result: TermResult) {
  if (!result.ok) throw new OperationError(result.status, TERM_CODES[result.code], result.message);
  return result.term;
}

const listAppTerms = operation({
  name: "list_app_terms",
  title: "List the categories and tags of an app",
  description:
    "Lists the categories and the tags that were set up for one app in the Studio, by name. Posts do not have to use them.",
  area: "studio",
  scope: "read",
  permissions: ["blog.categories"],
  http: { method: "GET", path: "/apps/{slug}/terms" },
  marks: { destructive: false, public: false },
  input: z.strictObject({ slug: appField }),
  output: z.object({ terms: z.array(term).describe("Categories first, then tags.") }),
  async run(ctx, { slug }) {
    await requireApp(ctx, slug);
    return { terms: (await appTermsOf(ctx.studio.db, [slug])).get(slug) ?? [] };
  },
});

const addAppTerm = operation({
  name: "add_app_term",
  title: "Add a category or a tag to an app",
  description: "Adds one category or one tag to the list of an app. Posts are not changed.",
  area: "studio",
  scope: "write",
  permissions: ["blog.categories"],
  http: { method: "POST", path: "/apps/{slug}/terms" },
  marks: { destructive: false, public: false },
  input: z.strictObject({
    slug: appField,
    kind: z.enum(TERM_KINDS).describe("Whether it is a category or a tag."),
    name: termName,
  }),
  output: term,
  async run(ctx, { slug, kind, name }) {
    await requireApp(ctx, slug);
    return termOf(await addTerm(ctx.studio.db, ctx.actor, slug, { kind, name }));
  },
});

const renameAppTerm = operation({
  name: "rename_app_term",
  title: "Rename a category or a tag of an app",
  description:
    "Gives one category or one tag in the list of an app another name. Posts that are already written keep the old word.",
  area: "studio",
  scope: "write",
  permissions: ["blog.categories"],
  http: { method: "PATCH", path: "/apps/{slug}/terms/{id}" },
  marks: { destructive: false, public: false },
  input: z.strictObject({ slug: appField, id: idField("the category or tag"), name: termName }),
  output: term,
  async run(ctx, { slug, id, name }) {
    await requireApp(ctx, slug);
    return termOf(await renameTerm(ctx.studio.db, ctx.actor, slug, id, name));
  },
});

const removeAppTerm = operation({
  name: "remove_app_term",
  title: "Remove a category or a tag of an app",
  description:
    "Takes one category or one tag out of the list of an app. Posts that are already written keep the word.",
  area: "studio",
  scope: "write",
  permissions: ["blog.categories"],
  http: { method: "DELETE", path: "/apps/{slug}/terms/{id}" },
  marks: { destructive: true, public: false },
  input: z.strictObject({ slug: appField, id: idField("the category or tag") }),
  output: term,
  async run(ctx, { slug, id }) {
    await requireApp(ctx, slug);
    return termOf(await removeTerm(ctx.studio.db, ctx.actor, slug, id));
  },
});

export const studioOperations: readonly Operation[] = [
  studioInfo,
  needsAttention,
  getNumbers,
  listActivity,
  switchApp,
  createApp,
  changeAppName,
  takeAppOut,
  listAppTerms,
  addAppTerm,
  renameAppTerm,
  removeAppTerm,
];
