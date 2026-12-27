/**
 * Facebook Pages adapter, Graph API with Page tokens. Docs read 2026-12-21 (see docs/network-apis.md):
 * developers.facebook.com/docs/pages-api/posts, /video-api/guides/publishing, /graph-api/guides/error-handling,
 * /graph-api/overview/rate-limiting, /platforminsights/page.
 */
import { authMethods } from "./base";
import { withLink } from "./counting";
import { PermanentError } from "./errors";
import { graphHeaders, graphUrl, readInsights } from "./graph";
import { createHttp } from "./http";
import { NETWORK_LIMITS } from "./limits";
import type {
  AdapterDeps,
  Credentials,
  MetricSnapshot,
  NetworkAdapter,
  PostMedia,
  PublishResult,
  RemotePost,
} from "./types";

/** Post-level metrics read for each Page post; metrics the network drops are simply absent. */
export const FACEBOOK_POST_METRICS = [
  "post_media_view",
  "post_reactions_like_total",
  "post_reactions_love_total",
  "post_reactions_wow_total",
];

const postUrl = (id: string) => `https://www.facebook.com/${id}`;

export function createFacebookAdapter(deps: AdapterDeps): NetworkAdapter {
  const http = createHttp(deps, "Facebook");
  const api = deps.settings.apiUrl;
  const version = deps.settings.graphVersion;
  const url = (path: string) => graphUrl(api, version, path);

  const file = async (media: PostMedia, field: string, fields: Record<string, string>) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    form.set(field, new Blob([await media.read()], { type: media.mimeType }), media.fileName);
    return form;
  };
  const upload = (creds: Credentials, page: string, kind: "photos" | "videos", form: FormData) =>
    http.call(
      url(`/${page}/${kind}`),
      { method: "POST", headers: graphHeaders(creds), multipart: form },
      creds,
    );

  return {
    network: "facebook",
    limits: NETWORK_LIMITS.facebook,
    ...authMethods("facebook", deps),

    async publish(creds, target, post): Promise<PublishResult> {
      const page = target.externalId;
      const images = post.media.filter((m) => m.kind === "image");
      const video = post.media.find((m) => m.kind === "video");
      const idOf = (body: { id?: string; post_id?: string } | null, status: number) => {
        const id = body?.post_id ?? body?.id;
        if (!id)
          throw new PermanentError(
            "Facebook accepted the post but did not return its id",
            status,
            "rejected",
          );
        return String(id);
      };

      if (video) {
        const res = await upload(
          creds,
          page,
          "videos",
          await file(video, "source", {
            description: withLink(post.text, post.link?.url),
            ...(post.title ? { title: post.title } : {}),
          }),
        );
        const id = idOf(res.body, res.status);
        return { remoteId: id, url: postUrl(id) };
      }

      if (images.length === 1) {
        // A picture and its text are one post; a link cannot ride along, so it goes into the text.
        const image = images[0]!;
        const res = await upload(
          creds,
          page,
          "photos",
          await file(image, "source", {
            caption: withLink(post.text, post.link?.url),
            ...(image.altText ? { alt_text_custom: image.altText } : {}),
          }),
        );
        const id = idOf(res.body, res.status);
        return { remoteId: id, url: postUrl(id) };
      }

      const attached: Array<{ media_fbid: string }> = [];
      for (const image of images) {
        const res = await upload(
          creds,
          page,
          "photos",
          await file(image, "source", {
            published: "false",
            ...(image.altText ? { alt_text_custom: image.altText } : {}),
          }),
        );
        attached.push({ media_fbid: String(res.body?.id) });
      }
      const res = await http.call(
        url(`/${page}/feed`),
        {
          method: "POST",
          headers: graphHeaders(creds),
          json: {
            message: post.text,
            ...(post.link && attached.length === 0 ? { link: post.link.url } : {}),
            ...(attached.length ? { attached_media: attached } : {}),
          },
        },
        creds,
      );
      const id = idOf(res.body, res.status);
      return { remoteId: id, url: postUrl(id) };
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
          "Facebook accepted the comment but did not return its id",
          res.status,
          "rejected",
        );
      return id;
    },

    async findRecent(creds, target, since): Promise<RemotePost[]> {
      const query = new URLSearchParams({
        fields: "id,message,created_time,permalink_url",
        since: String(Math.floor(since.getTime() / 1000)),
        limit: "50",
      });
      const res = await http.call(
        url(`/${target.externalId}/published_posts?${query}`),
        { headers: graphHeaders(creds) },
        creds,
      );
      return (res.body?.data ?? []).map(
        (p: { id: string; message?: string; created_time: string; permalink_url?: string }) => ({
          remoteId: String(p.id),
          url: p.permalink_url ?? postUrl(String(p.id)),
          text: String(p.message ?? ""),
          createdAt: new Date(p.created_time).toISOString(),
        }),
      );
    },

    async metrics(creds, _target, remoteIds): Promise<MetricSnapshot[]> {
      const out: MetricSnapshot[] = [];
      for (const id of remoteIds)
        out.push(await readInsights(http, api, version, creds, id, FACEBOOK_POST_METRICS));
      return out;
    },

    async remove(creds, _target, remoteId) {
      await http.call(url(`/${remoteId}`), { method: "DELETE", headers: graphHeaders(creds) }, creds);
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
