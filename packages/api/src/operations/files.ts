import { BLOG_POSITIONS } from "@studio/core/media/blog";
import { makeBlogCopy } from "@studio/core/media/blog-copy";
import { blogImageProblems } from "@studio/core/media/blog-rules";
import { imageFolderUrl, type SiteProfile } from "@studio/core/site/profile";
import { getSiteProfile } from "@studio/core/site/store";
import { DESCRIPTION_MAX } from "@studio/core/media/limits";
import { formatBytes } from "@studio/core/media/messages";
import { blogFileName } from "@studio/core/media/names";
import {
  changeRefusal,
  deleteMedia,
  describeMedia,
  getMedia,
  listMediaAfter,
  mediaInScope,
  mediaUsage,
  uploadMedia,
  usageFor,
  viewLink,
  type MediaRow,
} from "@studio/core/media/service";
import { sniffFile } from "@studio/core/media/sniff";
import { z } from "zod";
import {
  createdKey,
  idField,
  iso,
  notFound,
  operation,
  OperationError,
  pageInput,
  pageOf,
  pageOutput,
  requirePublish,
  requireRevision,
  revisionField,
  revisionOf,
  time,
  unwrap,
  type Operation,
  type OperationContext,
} from "../operation";
import { createdCursor } from "./keyset";
import { requireApp } from "./studio";

/** The library: images and videos that posts use. */

export const MAX_TOOL_IMAGE_BYTES = 4 * 1024 * 1024;
const COMPANY = "company";
const FILE = "That file";
const OTHER_WAYS = "Upload it on the Files page of the Studio, or send it as it is to POST /api/v1/media.";

const place = z
  .string()
  .min(1)
  .max(63)
  .describe(
    'An app\'s short name for files of that app only, or "company" for shared files, which the posts of every app can use.',
  );

const describeField = z
  .string()
  .trim()
  .min(1, "Describe what the image shows, for people who cannot see it.")
  .max(DESCRIPTION_MAX)
  .describe("What the picture shows, for people who cannot see it. Posts use it as the image's text.");

/** A file has no time of its last change; its description is all that can change. */
const fileRevision = (row: MediaRow) => ({ status: row.description, updatedAt: row.createdAt });

const summary = {
  id: idField("the file"),
  app: z.string().nullable().describe("The app it belongs to. null: every app shares it."),
  fileName: z.string().describe("The file's name."),
  kind: z.enum(["image", "video"]).describe("An image or a video."),
  mimeType: z.string().describe("The file's real type."),
  sizeBytes: z.number().int().describe("The size in bytes."),
  width: z.number().int().nullable().describe("Pixels."),
  height: z.number().int().nullable().describe("Pixels."),
  durationSeconds: z.number().nullable().describe("The length of a video."),
  description: z.string().describe("What the picture shows. Empty when nobody described it yet."),
  createdAt: time,
};

const summaryOf = (row: MediaRow) => ({
  id: row.id,
  app: row.appSlug,
  fileName: row.fileName,
  kind: row.mimeType.startsWith("video/") ? ("video" as const) : ("image" as const),
  mimeType: row.mimeType,
  sizeBytes: row.sizeBytes,
  width: row.width,
  height: row.height,
  durationSeconds: row.durationSeconds,
  description: row.description,
  createdAt: iso(row.createdAt),
});

const BLOG_ADDRESS =
  "For a shared file it holds {app}: put the short name of the post's app there. null: not usable in a blog post.";

/** The address a blog post uses for the picture, or null when the site cannot show this kind of file there. */
const blogAddress = (site: SiteProfile | null, row: MediaRow): string | null =>
  !site || blogImageProblems(row).some((p) => p.code === "not_image")
    ? null
    : `${row.appSlug ? imageFolderUrl(site, row.appSlug) : `${site.imageUrl}/`}${blogFileName(row)}`;

async function fileOf(ctx: OperationContext, id: string): Promise<MediaRow> {
  const row = await getMedia(ctx.studio.db, ctx.session, id);
  if (!row) throw notFound(FILE);
  return row;
}

/** A shared file is changed by whoever added it, or by a tool that reaches every app. */
function allowed(ctx: OperationContext, row: MediaRow): void {
  const refusal = changeRefusal(ctx.session, row);
  if (refusal) throw new OperationError(refusal.status, refusal.code, refusal.message);
}

/** The app column for a place, after checking that the tool reaches it. */
async function appOfPlace(ctx: OperationContext, app: string): Promise<string | null> {
  if (app === COMPANY) {
    if (!mediaInScope(ctx.session, { appSlug: null })) throw notFound("That app");
    return null;
  }
  await requireApp(ctx, app);
  return app;
}

const listFiles = operation({
  name: "list_files",
  title: "List files",
  description:
    "Images and videos in the library, newest first. Read one with get_file to see where it is used.",
  area: "files",
  scope: "read",
  permissions: ["blog.view"],
  http: { method: "GET", path: "/files" },
  marks: { destructive: false, public: false },
  input: z.strictObject({
    ...pageInput,
    app: place.optional(),
    kind: z.enum(["image", "video"]).optional().describe("Only images or only videos."),
    search: z.string().max(100).optional().describe("Part of the file's name or description."),
  }),
  output: z.object({ files: z.array(z.object(summary)), ...pageOutput }),
  async run(ctx, { limit, cursor, app, kind, search }) {
    const slug = app === undefined ? undefined : await appOfPlace(ctx, app);
    const rows = await listMediaAfter(
      ctx.studio.db,
      ctx.session,
      {
        ...(slug ? { app: slug } : {}),
        ...(slug === null ? { scope: "company" as const } : {}),
        ...(kind ? { type: kind } : {}),
        ...(search ? { search } : {}),
      },
      createdCursor(cursor),
      limit + 1,
    );
    const page = pageOf(rows, createdKey, { limit });
    return { files: page.items.map(summaryOf), nextCursor: page.nextCursor };
  },
});

const getFile = operation({
  name: "get_file",
  title: "Read a file's details",
  description:
    "One file with where it is used, whether it can be deleted, and the address a blog post uses for it. `link` opens the file itself for 15 minutes without signing in.",
  area: "files",
  scope: "read",
  permissions: ["blog.view"],
  http: { method: "GET", path: "/files/{id}" },
  marks: { destructive: false, public: false },
  input: z.strictObject({ id: idField("the file") }),
  output: z.object({
    ...summary,
    revision: z.string().describe("Send it back when you change the description."),
    link: z.string().describe("Opens the file for 15 minutes."),
    blogAddress: z
      .string()
      .nullable()
      .describe(`Use this as a post's cover or as an image in its text. ${BLOG_ADDRESS}`),
    blogProblems: z
      .array(z.string())
      .describe("What has to be fixed before the site takes the image in a post."),
    usedIn: z.array(
      z.object({
        kind: z.enum(["post", "social"]).describe("A blog post or a social post."),
        id: z.string().describe("The post's ID."),
        title: z.string().describe("The post's title or first words."),
        status: z.string().describe("The post's status."),
      }),
    ),
    usedElsewhere: z.number().int().describe("How many more posts use it, in apps you do not reach."),
    deletable: z.boolean().describe("false while a visible or scheduled post uses it."),
  }),
  async run(ctx, { id }) {
    const row = await fileOf(ctx, id);
    const usage = await mediaUsage(ctx.studio.db, row);
    const visible = await usageFor(ctx.studio.db, ctx.session, usage);
    return {
      ...summaryOf(row),
      revision: revisionOf(fileRevision(row)),
      link: await viewLink(ctx.studio.media(), row),
      blogAddress: blogAddress(await getSiteProfile(ctx.studio.db), row),
      blogProblems: blogImageProblems(row).map((p) => p.message),
      usedIn: visible.items.map((u) => ({ kind: u.kind, id: u.id, title: u.label, status: u.status })),
      usedElsewhere: visible.elsewhere,
      deletable: usage.blocking.length === 0,
    };
  },
});

const saved = {
  id: idField("the file"),
  app: z.string().nullable().describe("The app it belongs to. null: every app shares it."),
  fileName: z.string().describe("The file's name in the library."),
  mimeType: z.string().describe("The file's real type, read from its contents."),
  sizeBytes: z.number().int().describe("The size in the library, after camera and place data were removed."),
  width: z.number().int().nullable().describe("Pixels."),
  height: z.number().int().nullable().describe("Pixels."),
  blogAddress: z.string().nullable().describe(`The address a blog post uses for it. ${BLOG_ADDRESS}`),
  revision: z.string().describe("Send it back when you change the description."),
};
const savedOf = async (ctx: OperationContext, row: MediaRow) => ({
  id: row.id,
  app: row.appSlug,
  fileName: row.fileName,
  mimeType: row.mimeType,
  sizeBytes: row.sizeBytes,
  width: row.width,
  height: row.height,
  blogAddress: blogAddress(await getSiteProfile(ctx.studio.db), row),
  revision: revisionOf(fileRevision(row)),
});

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function imageBytes(data: string): Buffer {
  const compact = data.replace(/\s+/g, "");
  // The length is enough to refuse a large one before it is decoded.
  const size = Math.floor((compact.length * 3) / 4);
  if (size > MAX_TOOL_IMAGE_BYTES + 2)
    throw new OperationError(
      413,
      "too_large",
      `This image is ${formatBytes(size)}. Here an image can be at most ${formatBytes(MAX_TOOL_IMAGE_BYTES)}. ${OTHER_WAYS}`,
    );
  if (!BASE64.test(compact))
    throw new OperationError(400, "invalid_input", "The image could not be read.", {
      problems: [
        { field: "data", message: "Send the file itself as base64. The Studio does not fetch addresses." },
      ],
    });
  const bytes = Buffer.from(compact, "base64");
  if (bytes.length > MAX_TOOL_IMAGE_BYTES)
    throw new OperationError(
      413,
      "too_large",
      `This image is ${formatBytes(bytes.length)}. Here an image can be at most ${formatBytes(MAX_TOOL_IMAGE_BYTES)}. ${OTHER_WAYS}`,
    );
  return bytes;
}

const uploadImage = operation({
  name: "upload_image",
  title: "Upload an image",
  description:
    "Adds one JPEG, PNG, WebP, GIF or SVG image of at most 4 MB to the library, with its description. Camera and place data are removed. For larger files and videos use the Files page or POST /api/v1/media. The Studio never fetches a file from an address.",
  area: "files",
  scope: "write",
  permissions: ["blog.upload"],
  http: { method: "POST", path: "/files" },
  marks: { destructive: false, public: false },
  input: z.strictObject({
    app: place,
    fileName: z.string().min(1).max(200).describe("The file's name, such as warehouse.jpg."),
    description: describeField,
    data: z.string().min(1).describe("The image file as base64, at most 4 MB when decoded."),
  }),
  output: z.object(saved),
  async run(ctx, { app, fileName, description, data }) {
    const slug = await appOfPlace(ctx, app);
    const bytes = imageBytes(data);
    const type = await sniffFile(bytes);
    if (type?.kind === "video")
      throw new OperationError(415, "unsupported_type", `Only images can be uploaded here. ${OTHER_WAYS}`);
    const result = unwrap(
      await uploadMedia(ctx.studio.media(), ctx.actor, { app: slug, fileName, bytes, description }),
    );
    return await savedOf(ctx, result.media);
  },
});

/** A social post in any other state is approved and still to be sent, and sends the picture's description of that moment. */
const BEFORE_OR_AFTER_SENDING = new Set(["draft", "waiting_approval", "published"]);

const describeFile = operation({
  name: "describe_file",
  title: "Change a file's description",
  description:
    "Replaces the text that says what a picture shows. Blog posts that already use the file keep their own text; a social post sends the text of that moment, so while one is queued this needs the publish scope. A tool limited to some apps changes a shared file only when its member added it, or when the description is still empty.",
  area: "files",
  scope: "write",
  permissions: ["blog.upload"],
  http: { method: "PATCH", path: "/files/{id}" },
  marks: { destructive: false, public: true },
  input: z.strictObject({ id: idField("the file"), revision: revisionField, description: describeField }),
  output: z.object({ id: idField("the file"), revision: z.string().describe("The new revision.") }),
  async run(ctx, { id, revision, description }) {
    const row = await fileOf(ctx, id);
    if (row.description.trim()) allowed(ctx, row);
    const { items } = await mediaUsage(ctx.studio.db, row);
    if (items.some((i) => i.kind === "social" && !BEFORE_OR_AFTER_SENDING.has(i.status))) requirePublish(ctx);
    requireRevision(fileRevision(row), revision);
    const updated = await describeMedia(ctx.studio.media(), ctx.actor, row, description);
    return { id, revision: revisionOf(fileRevision(updated)) };
  },
});

const deleteFile = operation({
  name: "delete_file",
  title: "Delete a file",
  description:
    "Removes a file from the library for good. Refused while a visible or scheduled post uses it, and for a shared file that another member added when the tool is limited to some apps. There is no way back.",
  area: "files",
  scope: "write",
  permissions: ["blog.upload"],
  http: { method: "DELETE", path: "/files/{id}" },
  marks: { destructive: true, public: false },
  input: z.strictObject({ id: idField("the file") }),
  output: z.object({ id: idField("the file"), deleted: z.literal(true).describe("The file is gone.") }),
  async run(ctx, { id }) {
    const row = await fileOf(ctx, id);
    unwrap(await deleteMedia(ctx.studio.media(), ctx.session, ctx.actor, row));
    return { id, deleted: true as const };
  },
});

const blogCopy = operation({
  name: "make_blog_copy",
  title: "Make a smaller copy for the blog",
  description:
    "For an image over 1 MB, which the site does not take in a post: saves a smaller copy as a new file. The original stays.",
  area: "files",
  scope: "write",
  permissions: ["blog.upload"],
  http: { method: "POST", path: "/files/{id}/blog-copy" },
  marks: { destructive: false, public: false },
  input: z.strictObject({
    id: idField("the image"),
    crop: z
      .enum(["cover", "fit"])
      .describe("cover: cut to 16:9, for a cover image. fit: keep the whole picture."),
    position: z
      .enum(BLOG_POSITIONS as [string, ...string[]])
      .optional()
      .describe("With cover: which part of the picture to keep."),
  }),
  output: z.object({ ...saved, copyOf: idField("the original") }),
  async run(ctx, { id, crop, position }) {
    const row = await fileOf(ctx, id);
    const result = unwrap(
      await makeBlogCopy(ctx.studio.media(), ctx.actor, row, {
        crop,
        ...(position ? { position: position as (typeof BLOG_POSITIONS)[number] } : {}),
      }),
    );
    return { ...(await savedOf(ctx, result.media!)), copyOf: id };
  },
});

export const filesOperations: readonly Operation[] = [
  listFiles,
  getFile,
  uploadImage,
  describeFile,
  deleteFile,
  blogCopy,
];
