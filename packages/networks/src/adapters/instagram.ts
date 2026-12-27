/**
 * Instagram adapter, content publishing through the Instagram API with Facebook Login (Page token).
 * Docs read 2026-12-21 (see docs/network-apis.md): developers.facebook.com/docs/instagram-platform/content-publishing,
 * /instagram-platform/instagram-graph-api/reference/ig-user/media, /ig-user/media_publish, /ig-container, /ig-media/insights.
 * Media is fetched by Instagram from a public address, so each file needs `publicUrl()`.
 */
import { authMethods } from "./base";
import { withLink } from "./counting";
import { PermanentError, TemporaryError } from "./errors";
import { graphHeaders, graphUrl, readInsights } from "./graph";
import { createHttp } from "./http";
import { NETWORK_LIMITS } from "./limits";
import type {
  AdapterDeps,
  Credentials,
  MetricSnapshot,
  NetworkAdapter,
  PostMedia,
  PublishInput,
  PublishResult,
  RemotePost,
} from "./types";

/** Docs: poll a container at most once a minute for up to 5 minutes; shorter waits first because images finish at once. */
const POLL_WAITS_SECONDS = [2, 5, 10, 20, 30, 60, 60, 60, 60, 60];

export const INSTAGRAM_MEDIA_METRICS = [
  "reach",
  "views",
  "likes",
  "comments",
  "shares",
  "saved",
  "total_interactions",
];

export function createInstagramAdapter(deps: AdapterDeps): NetworkAdapter {
  const http = createHttp(deps, "Instagram");
  const api = deps.settings.apiUrl;
  const version = deps.settings.graphVersion;
  const url = (path: string) => graphUrl(api, version, path);

  async function createContainer(creds: Credentials, ig: string, fields: Record<string, unknown>) {
    const res = await http.call(
      url(`/${ig}/media`),
      { method: "POST", headers: graphHeaders(creds), json: fields },
      creds,
    );
    const id = res.body?.id;
    if (!id) throw new PermanentError("Instagram did not return a container id", res.status, "rejected");
    return String(id);
  }

  async function waitUntilReady(creds: Credentials, container: string): Promise<void> {
    for (const wait of POLL_WAITS_SECONDS) {
      const res = await http.call(
        url(`/${container}?fields=status_code,status`),
        { headers: graphHeaders(creds) },
        creds,
      );
      const code = String(res.body?.status_code ?? "");
      if (code === "FINISHED") return;
      if (code === "ERROR") {
        throw new PermanentError(
          `Instagram could not process the media: ${String(res.body?.status ?? "processing failed")}`,
          422,
          "content",
        );
      }
      if (code === "EXPIRED")
        throw new PermanentError("Instagram's upload expired before it was published", 410, "content");
      await http.sleep(wait * 1000);
    }
    throw new TemporaryError(
      "Instagram is still processing the media; the publish will be tried again",
      0,
      60,
    );
  }

  const addressOf = async (media: PostMedia) => {
    if (!media.publicUrl)
      throw new PermanentError(
        `${media.fileName} has no public address for Instagram to fetch`,
        0,
        "content",
      );
    return media.publicUrl();
  };

  async function containerFor(creds: Credentials, ig: string, post: PublishInput, caption: string) {
    const [only] = post.media;
    if (post.media.length === 1 && only) {
      return only.kind === "video"
        ? createContainer(creds, ig, {
            media_type: "REELS",
            video_url: await addressOf(only),
            caption,
            share_to_feed: true,
          })
        : createContainer(creds, ig, {
            image_url: await addressOf(only),
            caption,
            ...(only.altText ? { alt_text: only.altText.slice(0, 1000) } : {}),
          });
    }
    const children: string[] = [];
    for (const media of post.media) {
      children.push(
        media.kind === "video"
          ? await createContainer(creds, ig, {
              media_type: "VIDEO",
              video_url: await addressOf(media),
              is_carousel_item: true,
            })
          : await createContainer(creds, ig, {
              image_url: await addressOf(media),
              is_carousel_item: true,
              ...(media.altText ? { alt_text: media.altText.slice(0, 1000) } : {}),
            }),
      );
    }
    for (const child of children) await waitUntilReady(creds, child);
    return createContainer(creds, ig, { media_type: "CAROUSEL", children: children.join(","), caption });
  }

  return {
    network: "instagram",
    limits: NETWORK_LIMITS.instagram,
    ...authMethods("instagram", deps),

    async publish(creds, target, post): Promise<PublishResult> {
      const ig = target.externalId;
      if (post.media.length === 0)
        throw new PermanentError("Instagram needs an image or video", 400, "content");
      const caption = withLink(post.text, post.link?.url);
      const container = await containerFor(creds, ig, post, caption);
      await waitUntilReady(creds, container);
      const published = await http.call(
        url(`/${ig}/media_publish`),
        { method: "POST", headers: graphHeaders(creds), json: { creation_id: container } },
        creds,
      );
      const id = String(published.body?.id ?? "");
      if (!id)
        throw new PermanentError(
          "Instagram accepted the post but did not return its id",
          published.status,
          "rejected",
        );
      const detail = await http
        .call(url(`/${id}?fields=permalink`), { headers: graphHeaders(creds) }, creds)
        .catch(() => null);
      return { remoteId: id, url: detail?.body?.permalink ?? null };
    },

    commentRepeatable: false,
    async comment(creds, _target, remoteId, text): Promise<string> {
      const res = await http.call(
        url(`/${remoteId}/comments`),
        { method: "POST", headers: graphHeaders(creds), json: { message: text } },
        creds,
      );
      const id = String(res.body?.id ?? "");
      if (!id)
        throw new PermanentError(
          "Instagram accepted the comment but did not return its id",
          res.status,
          "rejected",
        );
      return id;
    },

    async findRecent(creds, target, since): Promise<RemotePost[]> {
      const res = await http.call(
        url(`/${target.externalId}/media?fields=id,caption,timestamp,permalink&limit=25`),
        { headers: graphHeaders(creds) },
        creds,
      );
      return (res.body?.data ?? [])
        .filter((m: { timestamp: string }) => Date.parse(m.timestamp) >= since.getTime())
        .map((m: { id: string; caption?: string; timestamp: string; permalink?: string }) => ({
          remoteId: String(m.id),
          url: m.permalink ?? null,
          text: String(m.caption ?? ""),
          createdAt: new Date(m.timestamp).toISOString(),
        }));
    },

    async metrics(creds, _target, remoteIds): Promise<MetricSnapshot[]> {
      const out: MetricSnapshot[] = [];
      for (const id of remoteIds)
        out.push(await readInsights(http, api, version, creds, id, INSTAGRAM_MEDIA_METRICS, null));
      return out;
    },

    async followers(creds, target): Promise<number | null> {
      const res = await http.call(
        url(`/${target.externalId}?fields=followers_count`),
        { headers: graphHeaders(creds) },
        creds,
      );
      return typeof res.body?.followers_count === "number" ? res.body.followers_count : null;
    },
  };
}
