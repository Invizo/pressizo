import { FIELD_LIMITS } from "../blog/limits";
import { PICTURES_A_MINUTE, PLACES, WRONG_KEYS } from "./guard";
import { MOST_ON_A_PAGE, PAGE_SIZE } from "./http";

/** The description of the API for websites. The same for every Studio of this version: it holds nothing of this one. */

const text = (description: string) => ({ type: "string", description });
const orNull = (schema: object, description: string) => ({ anyOf: [schema, { type: "null" }], description });
const object = (properties: Record<string, object>, description?: string) => ({
  type: "object",
  ...(description ? { description } : {}),
  required: Object.keys(properties),
  additionalProperties: false,
  properties,
});

const listed = {
  id: { type: "string", format: "uuid", description: "Stays the same when the post gets another address." },
  slug: text("The post's part of the address."),
  title: text("The title."),
  description: text(
    "One or two sentences about the post, for lists and search results. On the post's own page it belongs in the head only. May be empty.",
  ),
  date: { type: "string", format: "date", description: "The day the post carries." },
  updatedOn: orNull(
    { type: "string", format: "date" },
    'The day of the last update for readers, for "Updated on". Null when there was none after date. Minor edits do not count.',
  ),
  updatedAt: {
    type: "string",
    format: "date-time",
    description: "When anything about the post was last changed, tags and minor edits included.",
  },
  cover: orNull(
    object({
      url: text("The full address of the picture. It needs no key."),
      alt: text("The description of the picture, for people who cannot see it."),
      width: orNull({ type: "integer" }, "In pixels, null when not known."),
      height: orNull({ type: "integer" }, "In pixels, null when not known."),
    }),
    "Null when the post has none, or its picture is not in the Studio's library.",
  ),
  author: orNull(
    { type: "string" },
    "Who wrote it. Null while Author names is off for your website on Integrations, or when no name is known.",
  ),
  authorBio: orNull(
    { type: "string" },
    "What the author says about themselves, as plain text. Null like author, and while they have not written a bio.",
  ),
  authorPicture: orNull(
    object({
      url: text("The full address of the picture, a square WebP. It needs no key."),
      width: { type: "integer", description: "In pixels." },
      height: { type: "integer", description: "In pixels." },
    }),
    "Null when there is no authorBio, or the author has no picture.",
  ),
  category: orNull({ type: "string" }, "The post's category on your website, null when it has none there."),
  tags: { type: "array", items: { type: "string" }, description: "The post's tags. May be empty." },
  seoTitle: orNull({ type: "string" }, "A title for search engines, null when it is the same."),
  canonicalUrl: orNull({ type: "string" }, "Where the text was published first, null when it was here."),
};

const SCHEMAS = {
  ListedPost: object(listed, "A visible post without its text."),
  Post: object(
    {
      ...listed,
      schema: orNull(
        { type: "array", items: { type: "object", additionalProperties: true } },
        "Structured data the writer added (JSON-LD), each part for a script tag of its own. Write every < as \\u003c in there. Null when there is none.",
      ),
      markdown: text(
        "The text as it was written, with full picture addresses. A link that opens in a new tab or is nofollow, sponsored or UGC is an <a> tag with target and rel. The text may hold other raw HTML: escape that when you render it.",
      ),
      html: text(
        "The text as HTML. Links have the target and rel their writer chose. Other HTML from the text is shown as text, and unsafe links are left out. When the writer asked for a table of contents, a nav with links stands before the first h2, and each h2 has an id.",
      ),
    },
    "A visible post with its text.",
  ),
  Category: object(
    {
      name: text('Written as in "category" of a post.'),
      posts: { type: "integer", description: "How many posts of your website have it." },
    },
    "A category that at least one visible post has.",
  ),
  Error: object({ error: object({ code: text("For programs."), message: text("For people.") }) }),
};

const ref = (name: keyof typeof SCHEMAS) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: object) => ({ "application/json": { schema } });
const failed = (description: string, headers?: object) => ({
  description,
  ...(headers ? { headers } : {}),
  content: json(ref("Error")),
});
const wait = {
  "Retry-After": { description: "Seconds to wait before the next request.", schema: { type: "integer" } },
};
const etag = {
  ETag: {
    description: "Send it back as If-None-Match to get 304 while nothing changed.",
    schema: { type: "string" },
  },
};
const app = {
  name: "app",
  in: "path",
  required: true,
  description: "The app the key was made for.",
  schema: { type: "string" },
};
const mark = { name: "If-None-Match", in: "header", required: false, schema: { type: "string" } };

const keyedAnswers = {
  "304": { description: "Nothing changed since the answer with that mark." },
  "401": failed("The key is missing, has ended or never existed."),
  "404": failed(
    "Nothing to read here. The same answer for a hidden post, for another app and for a wrong address.",
  ),
  "429": failed(
    `The key is over its limit, or ${WRONG_KEYS.limit} wrong keys came from this network address within 15 minutes.`,
    wait,
  ),
  "503": failed(
    `Website access is paused, or ${PLACES} requests are being answered already. Show your copy and ask later.`,
    wait,
  ),
};

const pictureRefused = {
  "429": failed(`More than ${PICTURES_A_MINUTE} pictures a minute for this network address.`, wait),
  "503": failed("Website access is paused, or too many pictures are being sent already.", wait),
};

export const websiteOpenApi = (appUrl: string) => ({
  openapi: "3.1.0",
  info: {
    title: "Pressizo for websites",
    version: "1",
    description:
      "Reads the visible posts of one app. Call it from your server, never from a page: the key would be readable there.",
  },
  servers: [{ url: `${appUrl.replace(/\/+$/, "")}/api/content/v1` }],
  security: [{ websiteKey: [] }],
  paths: {
    "/{app}/posts": {
      get: {
        operationId: "listPosts",
        summary: "The visible posts, newest first",
        parameters: [
          app,
          {
            name: "limit",
            in: "query",
            required: false,
            description: "Posts in one answer.",
            schema: { type: "integer", minimum: 1, maximum: MOST_ON_A_PAGE, default: PAGE_SIZE },
          },
          {
            name: "cursor",
            in: "query",
            required: false,
            description: "nextCursor of the answer before, for the next page.",
            schema: { type: "string" },
          },
          {
            name: "category",
            in: "query",
            required: false,
            description:
              'Only the posts of this category, written exactly as in "category" of a post. Send it with every page.',
            schema: { type: "string", minLength: 1, maxLength: FIELD_LIMITS.tag },
          },
          mark,
        ],
        responses: {
          "200": {
            description: "One page of posts.",
            headers: etag,
            content: json(
              object({
                posts: { type: "array", items: ref("ListedPost") },
                nextCursor: orNull({ type: "string" }, "For the next page, null on the last one."),
              }),
            ),
          },
          "400": failed("limit, cursor or category is wrong. The message says which."),
          ...keyedAnswers,
        },
      },
    },
    "/{app}/posts/{slug}": {
      get: {
        operationId: "getPost",
        summary: "One visible post with its text",
        parameters: [
          app,
          {
            name: "slug",
            in: "path",
            required: true,
            description: "The slug of a listed post.",
            schema: { type: "string" },
          },
          mark,
        ],
        responses: {
          "200": { description: "The post.", headers: etag, content: json(object({ post: ref("Post") })) },
          ...keyedAnswers,
        },
      },
    },
    "/{app}/categories": {
      get: {
        operationId: "listCategories",
        summary: "The categories visible posts have, by name",
        parameters: [app, mark],
        responses: {
          "200": {
            description: "Every category with at least one visible post.",
            headers: etag,
            content: json(object({ categories: { type: "array", items: ref("Category") } })),
          },
          ...keyedAnswers,
        },
      },
    },
    "/{app}/images/{file}": {
      get: {
        operationId: "getPicture",
        summary: "A picture of a visible post",
        description: "Visitors' browsers load it, so it needs no key. It may be kept for a day.",
        security: [],
        parameters: [app, { name: "file", in: "path", required: true, schema: { type: "string" } }, mark],
        responses: {
          "200": {
            description: "The picture.",
            headers: etag,
            content: Object.fromEntries(
              ["image/jpeg", "image/png", "image/webp", "image/gif"].map((type) => [type, {}]),
            ),
          },
          "304": keyedAnswers["304"],
          "404": failed("No visible post shows this picture."),
          ...pictureRefused,
        },
      },
    },
    "/{app}/authors/{file}": {
      get: {
        operationId: "getAuthorPicture",
        summary: "The picture of the author of a visible post",
        description: "The address in authorPicture. Visitors' browsers load it, so it needs no key.",
        security: [],
        parameters: [app, { name: "file", in: "path", required: true, schema: { type: "string" } }, mark],
        responses: {
          "200": { description: "The picture.", headers: etag, content: { "image/webp": {} } },
          "304": keyedAnswers["304"],
          "404": failed("No visible post of your website names an author with this picture."),
          ...pictureRefused,
        },
      },
    },
  },
  components: {
    securitySchemes: {
      websiteKey: { type: "http", scheme: "bearer", description: "A website key, ivz_web_..." },
    },
    schemas: SCHEMAS,
  },
});
