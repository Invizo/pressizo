import { listAuthors, setAuthor } from "@studio/core/blog/author";
import { checkPost } from "@studio/core/blog/check-db";
import { DELETE_WORD } from "@studio/core/blog/delete-word";
import { BODY_MAX, editorState, FIELD_LIMITS, saveDraft } from "@studio/core/blog/draft";
import { getPost, listBlogApps, listPostsAfter, POST_STATUSES, type PostRow } from "@studio/core/blog/list";
import { sitesFor, type PostSite } from "@studio/core/blog/sites";
import { getSiteProfile } from "@studio/core/site/store";
import { createPost } from "@studio/github/blog/create";
import {
  deletePost,
  loadHistory,
  readVersion,
  restoreDeleted,
  restoreVersion,
} from "@studio/github/blog/history";
import { movePost } from "@studio/github/blog/move";
import { approvePost, REVIEW_NOTE_MAX, sendBack, sendForReview, takeBack } from "@studio/github/blog/review";
import { savePost } from "@studio/github/blog/save";
import {
  cancelSchedule,
  makeHidden,
  makeVisible,
  schedulePost,
  type VisibilityOutcome,
} from "@studio/github/blog/visibility";
import { z } from "zod";
import {
  createdKey,
  idField,
  iso,
  isoOrNull,
  notFound,
  operation,
  OperationError,
  requireZone,
  pageInput,
  pageOf,
  pageOutput,
  postDepsOf,
  requirePublish,
  requireRevision,
  revisionField,
  revisionOf,
  time,
  unwrap,
  type Operation,
  type OperationContext,
  type Problem,
} from "../operation";
import { createdCursor } from "./keyset";
import { appField, requireApp } from "./studio";

/** Blog posts: reading, writing, and what the site shows. */

const POST = "That post";
const id = idField("the post");
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const status = z
  .enum(POST_STATUSES)
  .describe(
    "hidden: a draft. in_review, scheduled, visible: on the site. failed: a planned publish did not work.",
  );

async function postOf(ctx: OperationContext, postId: string): Promise<PostRow> {
  const post = await getPost(ctx.studio.db, ctx.session, postId);
  if (!post) throw notFound(POST);
  return post;
}

const linkOf = (ctx: OperationContext, postId: string) => new URL(`/posts/${postId}`, ctx.studio.appUrl).href;

/** Visible, or on its way there without anyone acting again. */
const isLive = (post: PostRow) => post.status === "visible" || post.status === "scheduled";

type Refusal = { ok: false; status: number; code: string; message: string; problems?: unknown };

/**
 * As `unwrap`. A newer file on GitHub cannot be settled by reading the post again, so the answer says who settles it
 * and where.
 */
function settled<R extends { ok: true } | Refusal>(
  ctx: OperationContext,
  postId: string,
  result: R,
): Extract<R, { ok: true }> {
  if (!result.ok && result.code === "conflict")
    throw new OperationError(
      409,
      "conflict",
      `${result.message} A member does that in the Studio: ${linkOf(ctx, postId)}`,
    );
  return unwrap(result as { ok: true } | (Refusal & { problems?: Problem[] })) as Extract<R, { ok: true }>;
}

/** What a changing call answers: never the text, because a repeat key keeps the answer. */
const changed = {
  id,
  status,
  revision: z.string().describe("The new revision, for the next change."),
  scheduledAt: time.nullable(),
  message: z.string().describe("What happened, in the Studio's words."),
};

async function changedPost(ctx: OperationContext, postId: string, message: string) {
  const post = await postOf(ctx, postId);
  return {
    id: post.id,
    status: post.status,
    revision: revisionOf(post),
    scheduledAt: isoOrNull(post.scheduledAt),
    message,
  };
}

const problemsField = z
  .array(z.object({ field: z.string(), message: z.string() }))
  .describe("What has to be fixed before the post can be saved to the site's repository. Empty: nothing.");

async function problemsOf(ctx: OperationContext, post: PostRow) {
  const { fields, body } = editorState(post);
  const { problems } = await checkPost(ctx.studio.db, {
    postId: post.id,
    app: post.appSlug,
    fields,
    body,
    site: await getSiteProfile(ctx.studio.db),
    saved: post,
    scope: ctx.session.member.appScope,
  });
  return problems.map(({ field, message }) => ({ field, message }));
}

// Reading

const listPosts = operation({
  name: "list_posts",
  title: "List blog posts",
  description:
    "Blog posts of the apps this tool reaches, newest first, without their text. Only apps whose blog is on. Read one with get_post.",
  area: "blog",
  scope: "read",
  permissions: ["blog.view"],
  http: { method: "GET", path: "/posts" },
  marks: { destructive: false, public: false },
  input: z.strictObject({
    ...pageInput,
    app: appField.optional().describe("Only posts on this app's website, as their main one or another."),
    status: status.optional(),
    author: z.string().max(200).optional().describe("Only posts of this author, by the full name."),
    search: z.string().max(200).optional().describe("Part of the title or address."),
  }),
  output: z.object({
    posts: z.array(
      z.object({
        id,
        app: z.string().describe("The app of the post's main website, by its short name."),
        websites: z.array(z.string()).describe("The apps of the other websites the post is on."),
        otherWebsites: z
          .number()
          .int()
          .describe("How many more websites the post is on that this tool cannot reach."),
        title: z.string().describe("The saved title."),
        slug: z.string().describe("The last part of the post's address on the site."),
        status,
        author: z.string().describe("Who wrote it."),
        date: z.string().describe("The date shown on the site, as 2027-01-31."),
        scheduledAt: time.nullable(),
        createdAt: time,
        updatedAt: time,
      }),
    ),
    ...pageOutput,
  }),
  async run(ctx, { limit, cursor, app, ...filters }) {
    if (app !== undefined) await requireApp(ctx, app);
    const rows = await listPostsAfter(
      ctx.studio.db,
      ctx.session,
      { app: app ?? null, ...filters },
      createdCursor(cursor),
      limit + 1,
    );
    const page = pageOf(rows, createdKey, { limit });
    return {
      posts: page.items.map((p) => ({
        id: p.id,
        app: p.appSlug,
        websites: p.sites.map((s) => s.slug),
        otherWebsites: p.otherSites,
        title: p.title,
        slug: p.slug,
        status: p.status,
        author: p.authorName,
        date: p.date,
        scheduledAt: isoOrNull(p.scheduledAt),
        createdAt: iso(p.createdAt),
        updatedAt: iso(p.updatedAt),
      })),
      nextCursor: page.nextCursor,
    };
  },
});

const readPost = operation({
  name: "get_post",
  title: "Read a blog post",
  description:
    "One post with its text as the editor shows it: the unsaved draft when there is one, else the saved post. Send `revision` back with every change.",
  area: "blog",
  scope: "read",
  permissions: ["blog.view"],
  http: { method: "GET", path: "/posts/{id}" },
  marks: { destructive: false, public: false },
  input: z.strictObject({ id }),
  output: z.object({
    id,
    app: z.string().describe("The app's short name."),
    status,
    revision: z.string().describe("Send it back when you change the post."),
    title: z.string().describe("The title."),
    slug: z.string().describe("The last part of the address on the site."),
    description: z.string().describe("The short description under the title, for search engines and lists."),
    date: z.string().describe("The date shown on the site, as 2027-01-31."),
    cover: z.string().describe("The address of the cover image. Empty: none."),
    coverAlt: z.string().describe("What the cover image shows."),
    seoTitle: z.string().describe("Sent to the site when its setup has a field for it."),
    canonicalUrl: z.string().describe("Sent to the site when its setup has a field for it."),
    focusKeyword: z
      .string()
      .describe("What the SEO checks of the editor look for. It stays in the Studio. Empty: none."),
    schemaMarkup: z
      .string()
      .describe(
        "Structured data for search engines, as JSON-LD. Websites get it through the website API. Empty: none.",
      ),
    showContents: z
      .boolean()
      .describe("Whether websites get a table of contents, made of the ## headings, before the first one."),
    tags: z.array(z.string()).describe("Sent to the site when its setup has a field for it."),
    category: z.string().describe("The category on its app's website. Empty: none."),
    websites: z
      .array(
        z.object({
          app: z.string().describe("The app's short name."),
          slug: z.string().describe("The last part of the address on that website."),
          category: z.string().describe("The category there. Empty: none."),
          tags: z.array(z.string()).describe("The tags there."),
          date: z.string().describe("The date shown there, as 2027-01-31."),
        }),
      )
      .describe(
        "The other websites the post is on, with what differs there. Its own app is not in the list.",
      ),
    otherWebsites: z
      .number()
      .int()
      .describe("How many more websites the post is on that this tool cannot reach."),
    body: z.string().describe("The text, in Markdown."),
    unsavedChanges: z
      .boolean()
      .describe("true: this text is newer than the one in the site's repository. save_post puts it there."),
    problems: problemsField,
    author: z.string().describe("Who wrote it."),
    scheduledAt: time.nullable(),
    reviewNote: z
      .string()
      .nullable()
      .describe("What the reviewer asked to change, after a post was sent back."),
    lastError: z.string().nullable().describe("Why the planned publish did not work."),
    createdAt: time,
    updatedAt: time,
    link: z.string().describe("The post in the Studio."),
  }),
  async run(ctx, input) {
    const post = await postOf(ctx, input.id);
    const state = editorState(post);
    const { sites, ...fields } = state.fields;
    const reach = sitesFor(ctx.session, sites);
    return {
      id: post.id,
      app: post.appSlug,
      status: post.status,
      revision: revisionOf(post),
      ...fields,
      websites: reach.sites,
      otherWebsites: reach.others,
      body: state.body,
      unsavedChanges: state.hasDraft || post.fileSha === null,
      problems: await problemsOf(ctx, post),
      author: post.authorName,
      scheduledAt: isoOrNull(post.scheduledAt),
      reviewNote: post.reviewNote,
      lastError: post.lastError,
      createdAt: iso(post.createdAt),
      updatedAt: iso(post.updatedAt),
      link: linkOf(ctx, post.id),
    };
  },
});

const versionField = z
  .string()
  .regex(/^[0-9a-f]{7,40}$/i, "Use a version from get_post_history.")
  .describe("The version's ID from get_post_history.");

const postHistory = operation({
  name: "get_post_history",
  title: "Versions of a blog post",
  description:
    "The last 30 saved versions of a post, newest first, from the site's repository. With `version` the answer also holds the whole file of that version, to compare it or before restore_post_version.",
  area: "blog",
  scope: "read",
  permissions: ["blog.view"],
  http: { method: "GET", path: "/posts/{id}/history" },
  marks: { destructive: false, public: false },
  input: z.strictObject({ id, version: versionField.optional() }),
  output: z.object({
    versions: z.array(
      z.object({
        version: z.string().describe("The version's ID."),
        message: z.string().describe("What was done."),
        author: z.string().describe("Who saved it."),
        at: time,
        current: z.boolean().describe("true: this is what the repository holds now."),
      }),
    ),
    stale: z.boolean().describe("true: GitHub did not answer, so this is the list as it was last seen."),
    file: z.string().nullable().describe("The file of the version you asked for, with its fields on top."),
  }),
  async run(ctx, { id: postId, version }) {
    await postOf(ctx, postId);
    const deps = await postDepsOf(ctx);
    const history = unwrap(await loadHistory(deps, ctx.session, postId));
    const one = version === undefined ? null : unwrap(await readVersion(deps, ctx.session, postId, version));
    return {
      versions: history.revisions.map((r) => ({
        version: r.sha,
        message: r.message,
        author: r.authorName,
        at: iso(new Date(r.date)),
        current: r.current,
      })),
      stale: history.stale,
      file: one?.text ?? null,
    };
  },
});

// Writing

const fieldText = (max: number, what: string) => z.string().max(max).optional().describe(what);

const day = z
  .string()
  .regex(DAY, "Write the day as 2027-01-31.")
  .optional()
  .describe("The date shown on the site, as 2027-01-31.");

/** What a draft holds besides its title and date. */
const draftFields = {
  slug: fieldText(FIELD_LIMITS.slug, "The last part of the address: small letters, digits and hyphens."),
  description: fieldText(
    FIELD_LIMITS.description,
    "One or two sentences. studio_info says how long the site allows it to be.",
  ),
  cover: fieldText(
    FIELD_LIMITS.cover,
    "The cover image: the blogAddress of a file, from upload_image or get_file. Empty removes it.",
  ),
  coverAlt: fieldText(FIELD_LIMITS.coverAlt, "What the cover image shows, for people who cannot see it."),
  seoTitle: fieldText(
    FIELD_LIMITS.seoTitle,
    "A title for search engines. Sent to the site when its setup has a field for it.",
  ),
  canonicalUrl: fieldText(
    FIELD_LIMITS.canonicalUrl,
    "The address of the original, when the text appeared elsewhere first. Sent to the site when its setup has a field for it.",
  ),
  focusKeyword: fieldText(
    FIELD_LIMITS.focusKeyword,
    "The word or phrase the post should be found for. The SEO checks of the editor look for it; it stays in the Studio. Empty removes it.",
  ),
  schemaMarkup: fieldText(
    FIELD_LIMITS.schemaMarkup,
    'Structured data for search engines, as JSON-LD: one object or a list, each with "@context": "https://schema.org" and "@type", such as FAQPage. It says only what the post says. Websites have article data of their own, so leave that out. Empty removes it.',
  ),
  showContents: z
    .boolean()
    .optional()
    .describe(
      "true: websites get a table of contents before the first ## heading, with a link to each one. Do not write such a list into the text as well.",
    ),
  tags: z
    .array(z.string().max(FIELD_LIMITS.tag))
    .max(FIELD_LIMITS.tags)
    .optional()
    .describe("Replaces all tags. Sent to the site when its setup has a field for it."),
  category: fieldText(
    FIELD_LIMITS.tag,
    "The category on its app's website. list_app_terms has those that were set up. Empty removes it.",
  ),
  body: fieldText(
    BODY_MAX,
    'The whole text in Markdown; it replaces the old text. Images use a file\'s blogAddress. Only a link that opens in a new tab or is nofollow, sponsored or UGC is a tag, with the parts of target and rel it needs: <a href="https://example.com" target="_blank" rel="noopener nofollow sponsored ugc">text</a>.',
  ),
};

const websitesField = z
  .array(
    z.strictObject({
      app: appField,
      slug: fieldText(FIELD_LIMITS.slug, "The last part of the address there."),
      category: fieldText(FIELD_LIMITS.tag, "The category there."),
      tags: z
        .array(z.string().max(FIELD_LIMITS.tag))
        .max(FIELD_LIMITS.tags)
        .optional()
        .describe("The tags there."),
      date: z
        .string()
        .regex(DAY, "Write the day as 2027-01-31.")
        .optional()
        .describe("The date shown there, as 2027-01-31."),
    }),
  )
  .max(100)
  .optional()
  .describe(
    "The other websites the post is on. Each entry has app, and may have slug, category, tags and date for that website. It replaces the list, so a website you leave out is taken off. What you leave out of an entry stays as it is; a new one starts with the post's address and date. Adding one works only while posts are kept in the Studio.",
  );

const newPost = operation({
  name: "create_post",
  title: "Create a blog post",
  description:
    "Starts a hidden post for one app with a title; its address is made from the title. Send the text and the other fields along, or write them later with update_post_draft.",
  area: "blog",
  scope: "write",
  permissions: ["blog.write"],
  http: { method: "POST", path: "/posts" },
  marks: { destructive: false, public: false },
  input: z.strictObject({
    app: appField,
    title: z.string().trim().min(1, "Write a title first.").max(200).describe("The title."),
    date: day.describe("The date shown on the site, as 2027-01-31. Today when left out."),
    ...draftFields,
  }),
  output: z.object({
    ...changed,
    problems: problemsField,
    slug: z.string().describe("The last part of the address on the site."),
    link: z.string().describe("The post in the Studio."),
  }),
  async run(ctx, { app, title, date, ...rest }) {
    const { db, timeZone, now } = ctx.studio;
    const made = unwrap(
      await createPost({ db, timeZone, now }, ctx.session, ctx.actor, {
        app,
        title,
        ...(date === undefined ? {} : { date }),
      }),
    );
    if (hasDraftFields(rest)) await writeDraft(ctx, await postOf(ctx, made.id), rest);
    const post = await postOf(ctx, made.id);
    return {
      ...(await changedPost(ctx, made.id, "Created as a hidden draft.")),
      problems: await problemsOf(ctx, post),
      slug: post.slug,
      link: linkOf(ctx, made.id),
    };
  },
});

type WebsiteInput = { app: string } & Partial<Omit<PostSite, "app">>;

/**
 * The websites a call names, with what it leaves out filled in: from the draft for one that is there already, else from
 * the post itself. saveDraft passes over a website it does not allow; here the caller hears which one and why.
 */
async function websitesOf(
  ctx: OperationContext,
  post: PostRow,
  now: ReturnType<typeof editorState>["fields"],
  main: Pick<PostSite, "slug" | "date">,
  given: WebsiteInput[],
): Promise<PostSite[]> {
  const refuse = (message: string) =>
    new OperationError(400, "invalid_input", "Nothing was changed.", {
      problems: [{ field: "websites", message }],
    });
  const open = new Set((await listBlogApps(ctx.studio.db, ctx.session.member.appScope)).map((a) => a.slug));
  const inStudio = (await getSiteProfile(ctx.studio.db))?.inStudio === true;
  return given.map((site, i) => {
    if (given.findIndex((g) => g.app === site.app) !== i) throw refuse(`"${site.app}" is named twice.`);
    if (site.app === post.appSlug)
      throw refuse(
        `"${site.app}" is the post's own app. Its address, category, tags and date are the post's.`,
      );
    if (!open.has(site.app))
      throw refuse(`There is no app "${site.app}" with a blog that this tool reaches.`);
    const before = now.sites.find((s) => s.app === site.app);
    if (!before && !inStudio)
      throw refuse("Posts are kept in a GitHub repository, so a post is on one website only.");
    return { slug: main.slug, date: main.date, category: "", tags: [], ...before, ...site };
  });
}

type DraftInput = { body?: string | undefined; websites?: WebsiteInput[] | undefined } & Record<
  string,
  unknown
>;
const hasDraftFields = (given: object) => Object.values(given).some((value) => value !== undefined);

/** Puts the given fields over the post's draft and leaves the others. */
async function writeDraft(
  ctx: OperationContext,
  post: PostRow,
  { body, websites, ...given }: DraftInput,
): Promise<void> {
  const fields = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));
  const now = editorState(post);
  const next = { ...now.fields, ...fields };
  const sites = websites ? await websitesOf(ctx, post, now.fields, next, websites) : now.fields.sites;
  unwrap(
    await saveDraft(
      ctx.studio.db,
      ctx.session,
      post.id,
      { body: body ?? now.body, fields: { ...next, sites } },
      ctx.studio.now(),
    ),
  );
}

const updateDraft = operation({
  name: "update_post_draft",
  title: "Change a blog post's draft",
  description:
    "Changes the fields you send and keeps the others. The change stays a draft in the Studio: the site and its repository are not touched until save_post. The answer lists what still has to be fixed.",
  area: "blog",
  scope: "write",
  permissions: ["blog.write"],
  http: { method: "PATCH", path: "/posts/{id}" },
  marks: { destructive: false, public: false },
  input: z.strictObject({
    id,
    revision: revisionField,
    title: fieldText(FIELD_LIMITS.title, "The title, on one line."),
    date: day,
    ...draftFields,
    websites: websitesField,
  }),
  output: z.object({ ...changed, problems: problemsField }),
  async run(ctx, { id: postId, revision, ...given }) {
    if (!hasDraftFields(given))
      throw new OperationError(400, "invalid_input", "Nothing to change was sent.", {
        problems: [{ field: "body", message: "Send at least one field to change, such as title or body." }],
      });
    const post = await postOf(ctx, postId);
    requireRevision(post, revision);
    await writeDraft(ctx, post, given);
    return {
      ...(await changedPost(ctx, postId, "The draft was changed. The site is as it was.")),
      problems: await problemsOf(ctx, await postOf(ctx, postId)),
    };
  },
});

const saveToSite = operation({
  name: "save_post",
  title: "Save a blog post",
  description:
    "Checks the draft against the site's rules and commits it, with its images, to the site's repository. A hidden post stays hidden. Saving a visible or scheduled post changes the site, so it needs the publish scope.",
  area: "blog",
  scope: "write",
  permissions: ["blog.write"],
  http: { method: "POST", path: "/posts/{id}/save" },
  marks: { destructive: false, public: true },
  input: z.strictObject({
    id,
    revision: revisionField,
    minorEdit: z
      .boolean()
      .optional()
      .describe(
        "true: a published post keeps its updated date, as for a typo. Leave out for a change that readers should know of.",
      ),
  }),
  output: z.object({
    ...changed,
    commit: z.string().nullable().describe("The commit on GitHub. null: nothing had changed."),
  }),
  async run(ctx, { id: postId, revision, minorEdit }) {
    const post = await postOf(ctx, postId);
    if (isLive(post)) requirePublish(ctx, "blog.publish");
    requireRevision(post, revision);
    const deps = await postDepsOf(ctx);
    const saved = settled(ctx, postId, await savePost(deps, ctx.session, ctx.actor, postId, { minorEdit }));
    return {
      ...(await changedPost(
        ctx,
        postId,
        saved.unchanged
          ? "Nothing had changed, so nothing was committed."
          : "Saved to the site's repository.",
      )),
      commit: saved.commitSha,
    };
  },
});

const restorePostVersion = operation({
  name: "restore_post_version",
  title: "Go back to an older version",
  description:
    "Makes the post equal to an older version, as a new commit. The unsaved draft is dropped. Needs the publish scope when the post is visible or scheduled, or when the older version was visible.",
  area: "blog",
  scope: "write",
  permissions: ["blog.write"],
  http: { method: "POST", path: "/posts/{id}/restore" },
  marks: { destructive: true, public: true },
  input: z.strictObject({ id, revision: revisionField, version: versionField }),
  output: z.object(changed),
  async run(ctx, { id: postId, revision, version }) {
    const post = await postOf(ctx, postId);
    if (isLive(post)) requirePublish(ctx, "blog.publish");
    requireRevision(post, revision);
    const deps = await postDepsOf(ctx);
    const result = await restoreVersion(deps, ctx.session, ctx.actor, postId, version);
    // The service refuses before it commits when the older version was visible; the tool should hear which right is missing.
    if (!result.ok && result.code === "forbidden") requirePublish(ctx, "blog.publish");
    return changedPost(ctx, postId, settled(ctx, postId, result).message);
  },
});

const removePost = operation({
  name: "delete_post",
  title: "Delete a blog post",
  description:
    "Deletes a post and removes its file from the site's repository with a commit. undelete_post brings it back. Needs the publish scope when the post is visible or scheduled.",
  area: "blog",
  scope: "write",
  permissions: ["blog.delete"],
  http: { method: "DELETE", path: "/posts/{id}" },
  marks: { destructive: true, public: true },
  input: z.strictObject({ id, revision: revisionField }),
  output: z.object({
    id,
    deleted: z.literal(true).describe("The post is gone from the list."),
    message: z.string().describe("What happened, in the Studio's words."),
  }),
  async run(ctx, { id: postId, revision }) {
    const post = await postOf(ctx, postId);
    if (isLive(post)) requirePublish(ctx);
    requireRevision(post, revision);
    const deps = await postDepsOf(ctx);
    // The page asks a person to type the word; here the ID and the revision confirm the delete.
    const result = settled(ctx, postId, await deletePost(deps, ctx.session, ctx.actor, postId, DELETE_WORD));
    return { id: postId, deleted: true as const, message: result.message };
  },
});

const undeletePost = operation({
  name: "undelete_post",
  title: "Bring back a deleted blog post",
  description:
    "Brings a deleted post back as it was. Needs the publish scope when it was visible, because it then returns to the site.",
  area: "blog",
  scope: "write",
  permissions: ["blog.delete"],
  http: { method: "POST", path: "/posts/{id}/undelete" },
  marks: { destructive: false, public: true },
  input: z.strictObject({ id }),
  output: z.object(changed),
  async run(ctx, { id: postId }) {
    const deps = await postDepsOf(ctx);
    const result = unwrap(
      await restoreDeleted(deps, ctx.session, ctx.actor, postId, { onVisible: () => requirePublish(ctx) }),
    );
    return changedPost(ctx, postId, result.message);
  },
});

const askForReview = operation({
  name: "send_post_for_review",
  title: "Send a blog post for review",
  description:
    "Saves the draft to the site's repository as a hidden post and asks the members who may publish to look at it.",
  area: "blog",
  scope: "write",
  permissions: ["blog.write"],
  http: { method: "POST", path: "/posts/{id}/send-for-review" },
  marks: { destructive: false, public: false },
  input: z.strictObject({ id, revision: revisionField }),
  output: z.object(changed),
  async run(ctx, { id: postId, revision }) {
    requireRevision(await postOf(ctx, postId), revision);
    const deps = await postDepsOf(ctx);
    settled(ctx, postId, await sendForReview(deps, ctx.session, ctx.actor, postId));
    return changedPost(ctx, postId, "Sent for review. The members who may publish were told.");
  },
});

const takePostBack = operation({
  name: "take_post_back",
  title: "Take a blog post back from review",
  description:
    "Ends the review of a post that was sent for it, so its author can go on writing. The members who may publish see it no longer.",
  area: "blog",
  scope: "write",
  permissions: ["blog.write"],
  http: { method: "POST", path: "/posts/{id}/take-back" },
  marks: { destructive: false, public: false },
  input: z.strictObject({ id }),
  output: z.object(changed),
  async run(ctx, { id: postId }) {
    await postOf(ctx, postId);
    unwrap(await takeBack(await postDepsOf(ctx), ctx.session, ctx.actor, postId));
    return changedPost(ctx, postId, "Taken back. It can be changed again.");
  },
});

const movePostToApp = operation({
  name: "move_post_to_app",
  title: "Move a blog post to another app",
  description:
    "Moves a saved post with its pictures to another app, as one commit. When the post is on that website already, the two swap. A post that was never saved gets its app with update_post_draft. Needs the publish scope when the post is visible or scheduled.",
  area: "blog",
  scope: "write",
  permissions: ["blog.write"],
  http: { method: "POST", path: "/posts/{id}/move" },
  marks: { destructive: false, public: true },
  input: z.strictObject({ id, app: appField.describe("The short name of the app it moves to.") }),
  output: z.object(changed),
  async run(ctx, { id: postId, app }) {
    if (isLive(await postOf(ctx, postId))) requirePublish(ctx, "blog.publish");
    await requireApp(ctx, app);
    unwrap(await movePost(await postDepsOf(ctx), ctx.session, ctx.actor, postId, app));
    return changedPost(ctx, postId, "Moved to the other app.");
  },
});

const postAuthors = operation({
  name: "list_post_authors",
  title: "List who can be the author of a blog post",
  description: "The members who may write for the website of a post, with the IDs set_post_author takes.",
  area: "blog",
  scope: "read",
  permissions: ["blog.publish"],
  http: { method: "GET", path: "/posts/{id}/authors" },
  marks: { destructive: false, public: false },
  input: z.strictObject({ id }),
  output: z.object({
    items: z.array(
      z.object({
        id: z.uuid().describe("The member's ID."),
        name: z.string().describe("Their name, as readers see it."),
      }),
    ),
  }),
  async run(ctx, { id: postId }) {
    const post = await postOf(ctx, postId);
    const authors = await listAuthors(ctx.studio.db, post.appSlug);
    return { items: authors.map((a) => ({ id: a.id, name: a.name })) };
  },
});

const changeAuthor = operation({
  name: "set_post_author",
  title: "Change the author of a blog post",
  description:
    "Gives a post to another member, who then hears about its reviews. Where the app shows authors, readers see the name.",
  area: "blog",
  scope: "publish",
  permissions: ["blog.publish"],
  http: { method: "PUT", path: "/posts/{id}/author" },
  marks: { destructive: false, public: true },
  input: z.strictObject({ id, authorId: idField("the member, from list_post_authors") }),
  output: z.object(changed),
  async run(ctx, { id: postId, authorId }) {
    const { author } = unwrap(await setAuthor(ctx.studio.db, ctx.session, ctx.actor, postId, authorId));
    return changedPost(ctx, postId, `${author.name} is the author now.`);
  },
});

// What the site shows

const showPost = operation({
  name: "show_post",
  title: "Make a blog post visible",
  description:
    "Saves the draft and makes the post visible. The site shows it after its next deploy. Send the revision you read, so nobody's newer text goes out unread.",
  area: "blog",
  scope: "publish",
  permissions: ["blog.publish"],
  http: { method: "POST", path: "/posts/{id}/show" },
  marks: { destructive: false, public: true },
  input: z.strictObject({ id, revision: revisionField }),
  output: z.object(changed),
  async run(ctx, { id: postId, revision }) {
    requireRevision(await postOf(ctx, postId), revision);
    const deps = await postDepsOf(ctx);
    return finish(ctx, postId, await makeVisible(deps, ctx.session, ctx.actor, postId));
  },
});

const finish = async (ctx: OperationContext, postId: string, result: VisibilityOutcome) =>
  changedPost(ctx, postId, settled(ctx, postId, result).message);

const hidePost = operation({
  name: "hide_post",
  title: "Hide a visible blog post",
  description: "Takes a visible post off the site. It leaves the site after its next deploy.",
  area: "blog",
  scope: "publish",
  permissions: ["blog.publish"],
  http: { method: "POST", path: "/posts/{id}/hide" },
  marks: { destructive: false, public: true },
  input: z.strictObject({ id }),
  output: z.object(changed),
  async run(ctx, { id: postId }) {
    await postOf(ctx, postId);
    const deps = await postDepsOf(ctx);
    return finish(ctx, postId, await makeHidden(deps, ctx.session, ctx.actor, postId));
  },
});

const planPost = operation({
  name: "schedule_post",
  title: "Schedule a blog post",
  description:
    "Saves the draft now and makes the post visible at a time in the workspace time zone, which studio_info gives.",
  area: "blog",
  scope: "publish",
  permissions: ["blog.publish"],
  http: { method: "POST", path: "/posts/{id}/schedule" },
  marks: { destructive: false, public: true },
  input: z.strictObject({
    id,
    revision: revisionField,
    at: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Write the time as 2027-01-31T09:00.")
      .describe("The local time in the workspace time zone, as 2027-01-31T09:00."),
  }),
  output: z.object(changed),
  async run(ctx, { id: postId, revision, at }) {
    requireZone(ctx);
    requireRevision(await postOf(ctx, postId), revision);
    const deps = await postDepsOf(ctx);
    return finish(ctx, postId, await schedulePost(deps, ctx.session, ctx.actor, postId, at));
  },
});

const cancelPlan = operation({
  name: "cancel_post_schedule",
  title: "Cancel a blog post's schedule",
  description: "The scheduled post stays hidden and goes back to the drafts.",
  area: "blog",
  scope: "publish",
  permissions: ["blog.publish"],
  http: { method: "POST", path: "/posts/{id}/cancel-schedule" },
  marks: { destructive: false, public: false },
  input: z.strictObject({ id }),
  output: z.object(changed),
  async run(ctx, { id: postId }) {
    await postOf(ctx, postId);
    const deps = await postDepsOf(ctx);
    return finish(ctx, postId, await cancelSchedule(deps, ctx.session, ctx.actor, postId));
  },
});

const approve = operation({
  name: "approve_post",
  title: "Approve a blog post",
  description:
    "Accepts a post that waits for review and tells its author. It stays hidden until show_post or schedule_post.",
  area: "blog",
  scope: "publish",
  permissions: ["blog.publish"],
  http: { method: "POST", path: "/posts/{id}/approve" },
  marks: { destructive: false, public: false },
  input: z.strictObject({ id, revision: revisionField }),
  output: z.object(changed),
  async run(ctx, { id: postId, revision }) {
    requireRevision(await postOf(ctx, postId), revision);
    const deps = await postDepsOf(ctx);
    unwrap(await approvePost(deps, ctx.session, ctx.actor, postId));
    return changedPost(ctx, postId, "Approved. It stays hidden until it is made visible or scheduled.");
  },
});

const sendPostBack = operation({
  name: "send_post_back",
  title: "Send a blog post back to its author",
  description: "Returns a post that waits for review, with a note that says what has to change.",
  area: "blog",
  scope: "publish",
  permissions: ["blog.publish"],
  http: { method: "POST", path: "/posts/{id}/send-back" },
  marks: { destructive: false, public: false },
  input: z.strictObject({
    id,
    note: z
      .string()
      .trim()
      .min(1, "Write what needs to change, so the author knows what to do.")
      .max(REVIEW_NOTE_MAX)
      .describe("What has to change. The author reads it in the editor and by email."),
  }),
  output: z.object(changed),
  async run(ctx, { id: postId, note }) {
    await postOf(ctx, postId);
    const deps = await postDepsOf(ctx);
    unwrap(await sendBack(deps, ctx.session, ctx.actor, postId, note));
    return changedPost(ctx, postId, "Sent back to its author with your note.");
  },
});

export const blogOperations: readonly Operation[] = [
  listPosts,
  readPost,
  postHistory,
  newPost,
  updateDraft,
  saveToSite,
  restorePostVersion,
  removePost,
  undeletePost,
  askForReview,
  takePostBack,
  movePostToApp,
  postAuthors,
  changeAuthor,
  showPost,
  hidePost,
  planPost,
  cancelPlan,
  approve,
  sendPostBack,
];
