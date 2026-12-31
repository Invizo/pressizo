import { createHash } from "node:crypto";
import { AVATAR_SIZE, avatarFile } from "../auth/avatar";
import { hmac, safeEqual } from "../auth/hash";
import { FIELD_LIMITS } from "../blog/limits";
import { renderForWebsite } from "../blog/markdown";
import { readSchemaMarkup } from "../blog/schema-markup";
import { dayIn } from "../schedule/slots";
import { getSiteProfile } from "../site/store";
import { readTimeZone } from "../workspace/time-zone";
import {
  notFound,
  refusal,
  unavailable,
  WEBSITE_MESSAGES,
  withKey,
  withoutKey,
  type WebsiteDeps,
} from "./guard";
import {
  picturesOf,
  readAuthorPicture,
  readVisibleCategories,
  readVisiblePicture,
  readVisiblePost,
  readVisiblePosts,
  type ListedPost,
  type Place,
  type PostPicture,
  type StoredPicture,
} from "./read";

/** What a website asks for, answered. The routes under /api/content/v1 only call these. */

export const PAGE_SIZE = 20;
export const MOST_ON_A_PAGE = 100;
/** How long a browser may take for one picture before the rest is dropped. */
const SENDING_MS = 30_000;
const DAY_SECONDS = 86_400;
/** What the picture of an author takes at most while it is sent: a small WebP. */
const AUTHOR_PICTURE_BYTES = 256 * 1024;

export const LIMIT_MESSAGE = `"limit" has to be a whole number from 1 to ${MOST_ON_A_PAGE}.`;
const CATEGORY_MESSAGE = `"category" has to be the "category" of a post: 1 to ${FIELD_LIMITS.tag} characters on one line.`;
const bad = (message: string) => refusal(400, "invalid_input", message);
const tagOf = (content: string) =>
  `"${createHash("sha256").update(content).digest("base64url").slice(0, 27)}"`;

/** Whether the asker has this very content. A proxy that compresses puts W/ in front of the mark. */
function hasIt(request: Request, etag: string): boolean {
  const sent = request.headers.get("if-none-match");
  return !!sent && sent.split(",").some((t) => [etag, `W/${etag}`, "*"].includes(t.trim()));
}

const bodyFor = <T>(request: Request, body: T): T | null => (request.method === "HEAD" ? null : body);

const keyed = (etag: string) => ({ etag, "cache-control": "private, no-cache", vary: "Authorization" });

function jsonAnswer(request: Request, etag: string, content: string): Response {
  return new Response(bodyFor(request, content), {
    headers: { ...keyed(etag), "content-type": "application/json; charset=utf-8" },
  });
}
const sameAsBefore = (headers: Record<string, string>) => new Response(null, { status: 304, headers });

/** The place after which a page starts. Signed, so nobody has to guess what a made-up one would do to the query. */
const cursorTag = (secret: string, app: string, place: string) =>
  hmac(secret, "website-cursor", `${app}\0${place}`).slice(0, 20);

const cursorFor = (secret: string, app: string, { date, id }: Place): string =>
  Buffer.from(`${date}|${id}|${cursorTag(secret, app, `${date}|${id}`)}`).toString("base64url");

function readCursor(secret: string, app: string, value: string): Place | null {
  if (value.length > 200) return null;
  const [date = "", id = "", tag = "", ...rest] = Buffer.from(value, "base64url").toString("utf8").split("|");
  return rest.length === 0 && safeEqual(tag, cursorTag(secret, app, `${date}|${id}`)) ? { date, id } : null;
}

const apiAddress = (deps: WebsiteDeps, app: string) =>
  `${deps.appUrl.replace(/\/+$/, "")}/api/content/v1/${app}`;
const pictureAddress = (deps: WebsiteDeps, app: string, file: string) =>
  `${apiAddress(deps, app)}/images/${file}`;

/** The day of the update as the team counts days. Null when there is none to show beside the post's own date. */
function updatedOn({ contentUpdatedAt, date }: ListedPost, zone: string): string | null {
  const day = contentUpdatedAt && dayIn(contentUpdatedAt, zone);
  return day && day > date ? day : null;
}

/** Without a name there is nobody to say something about. */
function authorOf(deps: WebsiteDeps, app: string, { author, authorBio, authorImage }: ListedPost) {
  if (!author) return { author: null, authorBio: null, authorPicture: null };
  return {
    author,
    authorBio,
    authorPicture: authorImage
      ? {
          url: `${apiAddress(deps, app)}/authors/${avatarFile(authorImage)}.webp`,
          width: AVATAR_SIZE,
          height: AVATAR_SIZE,
        }
      : null,
  };
}

const zoneOf = async (deps: WebsiteDeps) => (await readTimeZone(deps.db, deps.startZone)).zone;

function listed(
  deps: WebsiteDeps,
  app: string,
  row: ListedPost,
  pictures: ReadonlyMap<string, PostPicture>,
  zone: string,
) {
  const cover = row.cover ? pictures.get(row.cover.trim()) : undefined;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    date: row.date,
    updatedOn: updatedOn(row, zone),
    updatedAt: row.updatedAt.toISOString(),
    cover: cover
      ? {
          url: pictureAddress(deps, app, cover.file),
          alt: row.coverAlt ?? "",
          width: cover.width,
          height: cover.height,
        }
      : null,
    ...authorOf(deps, app, row),
    category: row.category,
    tags: row.tags,
    seoTitle: row.seoTitle,
    canonicalUrl: row.canonicalUrl,
  };
}

/** The database refuses a text with a zero character, so what no post can have is turned away before. */
const isCategory = (name: string) =>
  // eslint-disable-next-line no-control-regex
  name !== "" && name.length <= FIELD_LIMITS.tag && !/[\u0000-\u001f\u007f]/.test(name);

/** An answer with a mark made from its content, or 304 for who has that content. */
function marked(request: Request, value: unknown): Response {
  const content = JSON.stringify(value);
  const etag = tagOf(content);
  return hasIt(request, etag) ? sameAsBefore(keyed(etag)) : jsonAnswer(request, etag, content);
}

export function answerPosts(deps: WebsiteDeps, request: Request, app: string): Promise<Response> {
  return withKey(deps, request, app, async () => {
    const query = new URL(request.url).searchParams;
    const wanted = query.get("limit");
    const limit = wanted === null ? PAGE_SIZE : /^\d{1,3}$/.test(wanted) ? Number(wanted) : 0;
    if (limit < 1 || limit > MOST_ON_A_PAGE) return bad(LIMIT_MESSAGE);
    const sent = query.get("cursor");
    const after = sent === null ? null : readCursor(deps.secret, app, sent);
    if (sent !== null && !after)
      return bad('"cursor" has to be the "nextCursor" of an answer of this Studio for the same app.');

    const category = query.get("category")?.trim() ?? null;
    if (category !== null && !isCategory(category)) return bad(CATEGORY_MESSAGE);

    const rows = await readVisiblePosts(deps.db, app, limit, after, category);
    const page = rows.slice(0, limit);
    const pictures = await picturesOf(deps.db, await getSiteProfile(deps.db), page);
    const zone = await zoneOf(deps);
    return marked(request, {
      posts: page.map((row) => listed(deps, app, row, pictures, zone)),
      nextCursor: rows.length > limit ? cursorFor(deps.secret, app, page.at(-1)!) : null,
    });
  });
}

/** For a menu on the website: the categories its visible posts have, with the number of posts. */
export function answerCategories(deps: WebsiteDeps, request: Request, app: string): Promise<Response> {
  return withKey(deps, request, app, async () =>
    marked(request, { categories: await readVisibleCategories(deps.db, app) }),
  );
}

/** Null without any, and for one that was stored in another way than through a save and cannot be read. */
function schemaOf(markup: string | null) {
  const schema = readSchemaMarkup(markup ?? "");
  return schema.ok && schema.items.length > 0 ? schema.items : null;
}

/** Raised when the HTML of an unchanged post would come out differently, so websites do not keep the old one. */
const HTML_VERSION = 2;

export function answerPost(
  deps: WebsiteDeps,
  request: Request,
  app: string,
  slug: string,
): Promise<Response> {
  return withKey(deps, request, app, async () => {
    const row = await readVisiblePost(deps.db, app, slug);
    if (!row) return notFound();
    const pictures = await picturesOf(deps.db, await getSiteProfile(deps.db), [row]);
    const addresses = new Map(
      [...pictures].map(([src, p]) => [
        src,
        { src: pictureAddress(deps, app, p.file), width: p.width, height: p.height },
      ]),
    );
    const post = {
      ...listed(deps, app, row, pictures, await zoneOf(deps)),
      schema: schemaOf(row.schemaMarkup),
      markdown: withAddresses(row.body, addresses),
    };
    const options = { contents: row.showContents };
    const etag = tagOf(`${HTML_VERSION}${JSON.stringify([options, post])}`);
    if (hasIt(request, etag)) return sameAsBefore(keyed(etag));
    const html = renderForWebsite(row.body, addresses, options);
    return jsonAnswer(request, etag, JSON.stringify({ post: { ...post, html } }));
  });
}

/** The writer's text names pictures by their address on the site. A website that renders it itself needs the full one. */
function withAddresses(body: string, addresses: ReadonlyMap<string, { src: string }>): string {
  return body.replace(
    /(!\[[^\]]{0,1000}\]\(\s*<?)([^)\s>]+)/g,
    (all, start: string, src: string) => `${start}${addresses.get(src)?.src ?? src}`,
  );
}

export function answerPicture(
  deps: WebsiteDeps,
  request: Request,
  app: string,
  file: string,
): Promise<Response> {
  return sendPicture(deps, request, async () =>
    readVisiblePicture(deps.db, await getSiteProfile(deps.db), app, file),
  );
}

/** The picture of who wrote a visible post, for a website that may name them. */
export function answerAuthorPicture(
  deps: WebsiteDeps,
  request: Request,
  app: string,
  file: string,
): Promise<Response> {
  return sendPicture(deps, request, () => readAuthorPicture(deps.db, app, file));
}

function sendPicture(
  deps: WebsiteDeps,
  request: Request,
  find: () => Promise<StoredPicture | null>,
): Promise<Response> {
  return withoutKey(deps, request, async (signal, network) => {
    const picture = await find();
    if (!picture) return notFound();
    // The name holds the file's ID, and a file never changes.
    const etag = `"${picture.file}"`;
    const headers = { etag, "cache-control": `public, max-age=${DAY_SECONDS}` };
    if (hasIt(request, etag)) return sameAsBefore(headers);
    const about = {
      ...headers,
      "content-type": picture.mimeType,
      ...(picture.sizeBytes === null ? {} : { "content-length": String(picture.sizeBytes) }),
      "x-content-type-options": "nosniff",
    };
    if (request.method === "HEAD") return new Response(null, { headers: about });
    const release = deps.state.sending.take(picture.sizeBytes ?? AUTHOR_PICTURE_BYTES, network);
    if (!release) return unavailable("busy", WEBSITE_MESSAGES.busy, 2);
    try {
      const bytes = await deps.store.get(picture.storageKey, signal);
      signal.throwIfAborted();
      return new Response(slowly(bytes, release), {
        headers: { ...about, "content-length": String(bytes.length) },
      });
    } catch (error) {
      release();
      throw error;
    }
  });
}

const PART_BYTES = 64 * 1024;

/** Hands out the bytes as fast as the browser takes them, and lets go of them at the end, whatever that is. */
function slowly(bytes: Buffer, release: () => void): ReadableStream<Uint8Array> {
  let at = 0;
  let timer: NodeJS.Timeout | undefined;
  const end = () => {
    clearTimeout(timer);
    release();
  };
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        timer = setTimeout(() => {
          release();
          controller.error(new Error("The browser took too long for a picture."));
        }, SENDING_MS);
        timer.unref();
      },
      pull(controller) {
        if (at < bytes.length) controller.enqueue(new Uint8Array(bytes.subarray(at, (at += PART_BYTES))));
        if (at < bytes.length) return;
        end();
        controller.close();
      },
      cancel: end,
    },
    { highWaterMark: 0 },
  );
}
