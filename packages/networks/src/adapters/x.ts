/**
 * X adapter, API v2. Docs read 2026-12-21 (see docs/network-apis.md):
 * docs.x.com/x-api/posts/creation-of-a-post, /x-api/media/quickstart/media-upload-chunked,
 * /x-api/media/metadata-create, /x-api/users/get-posts, /x-api/fundamentals/metrics, /x-api/fundamentals/rate-limits.
 */
import { authMethods } from "./base";
import { withLink } from "./counting";
import { PermanentError } from "./errors";
import { bearerHeader, createHttp, type Http } from "./http";
import { NETWORK_LIMITS } from "./limits";
import type {
  AdapterDeps,
  AdapterTarget,
  Credentials,
  MetricSnapshot,
  NetworkAdapter,
  PostMedia,
  PublishInput,
  PublishResult,
  RemotePost,
} from "./types";

const SEGMENT_BYTES = 4 * 1024 * 1024; // docs: a segment is at most 8 MB; 4 MB keeps requests small
const MAX_STATUS_POLLS = 60;

const categoryOf = (m: PostMedia) =>
  m.kind === "video" ? "tweet_video" : m.mimeType === "image/gif" ? "tweet_gif" : "tweet_image";

async function uploadMedia(http: Http, api: string, creds: Credentials, media: PostMedia): Promise<string> {
  const auth = bearerHeader(creds.accessToken);
  const bytes = await media.read();
  const init = await http.call(
    `${api}/2/media/upload/initialize`,
    {
      method: "POST",
      headers: auth,
      json: { media_type: media.mimeType, total_bytes: bytes.length, media_category: categoryOf(media) },
    },
    creds,
  );
  const id = String(init.body?.data?.id ?? "");
  if (!id) throw new PermanentError("X did not return a media id", init.status, "rejected");
  for (let index = 0, offset = 0; offset < bytes.length; index += 1, offset += SEGMENT_BYTES) {
    const form = new FormData();
    form.set("segment_index", String(index));
    form.set(
      "media",
      new Blob([bytes.slice(offset, offset + SEGMENT_BYTES)], { type: media.mimeType }),
      media.fileName,
    );
    await http.call(
      `${api}/2/media/upload/${id}/append`,
      { method: "POST", headers: auth, multipart: form },
      creds,
    );
  }
  const fin = await http.call(
    `${api}/2/media/upload/${id}/finalize`,
    { method: "POST", headers: auth },
    creds,
  );
  let info = fin.body?.data?.processing_info;
  for (let polls = 0; info && polls < MAX_STATUS_POLLS; polls += 1) {
    if (info.state === "succeeded") break;
    if (info.state === "failed") {
      throw new PermanentError(
        `X could not process ${media.fileName}: ${String(info.error?.message ?? "processing failed")}`,
        422,
        "content",
      );
    }
    await http.sleep(Math.max(1, Number(info.check_after_secs ?? 1)) * 1000);
    const status = await http.call(
      `${api}/2/media/upload?${new URLSearchParams({ command: "STATUS", media_id: id })}`,
      { headers: auth },
      creds,
    );
    info = status.body?.data?.processing_info;
  }
  if (info && info.state !== "succeeded") {
    throw new PermanentError(`X was still processing ${media.fileName} after waiting`, 408, "content");
  }
  if (media.kind === "image" && media.altText) {
    await http.call(
      `${api}/2/media/metadata`,
      {
        method: "POST",
        headers: auth,
        json: { id, metadata: { alt_text: { text: media.altText.slice(0, 1000) } } },
      },
      creds,
    );
  }
  return id;
}

const urlFor = (target: AdapterTarget, id: string) =>
  `https://x.com/${target.handle ? target.handle.replace(/^@/, "") : "i"}/status/${id}`;

export function createXAdapter(deps: AdapterDeps): NetworkAdapter {
  const http = createHttp(deps, "X");
  const api = deps.settings.apiUrl;
  return {
    network: "x",
    limits: NETWORK_LIMITS.x,
    ...authMethods("x", deps),

    async publish(creds, target, post: PublishInput, idempotencyKey): Promise<PublishResult> {
      const ids: string[] = [];
      for (const media of post.media) ids.push(await uploadMedia(http, api, creds, media));
      const text = withLink(post.text, post.link?.url);
      const res = await http.call(
        `${api}/2/tweets`,
        {
          method: "POST",
          headers: { ...bearerHeader(creds.accessToken), "idempotency-key": idempotencyKey },
          json: { text, ...(ids.length ? { media: { media_ids: ids } } : {}) },
        },
        creds,
      );
      const id = String(res.body?.data?.id ?? "");
      if (!id)
        throw new PermanentError("X accepted the post but did not return its id", res.status, "rejected");
      return { remoteId: id, url: urlFor(target, id) };
    },

    commentRepeatable: true,
    async comment(creds, _target, remoteId, text, idempotencyKey): Promise<string> {
      const res = await http.call(
        `${api}/2/tweets`,
        {
          method: "POST",
          headers: { ...bearerHeader(creds.accessToken), "idempotency-key": idempotencyKey },
          json: { text, reply: { in_reply_to_tweet_id: remoteId } },
        },
        creds,
      );
      const id = String(res.body?.data?.id ?? "");
      if (!id)
        throw new PermanentError("X accepted the comment but did not return its id", res.status, "rejected");
      return id;
    },

    async findRecent(creds, target, since): Promise<RemotePost[]> {
      const query = new URLSearchParams({
        max_results: "100",
        start_time: since.toISOString().replace(/\.\d+Z$/, "Z"),
        "tweet.fields": "created_at",
      });
      const res = await http.call(
        `${api}/2/users/${target.externalId}/tweets?${query}`,
        {
          headers: bearerHeader(creds.accessToken),
        },
        creds,
      );
      return (res.body?.data ?? []).map((t: { id: string; text: string; created_at: string }) => ({
        remoteId: String(t.id),
        url: urlFor(target, String(t.id)),
        text: String(t.text),
        createdAt: String(t.created_at),
      }));
    },

    async metrics(creds, _target, remoteIds): Promise<MetricSnapshot[]> {
      const out: MetricSnapshot[] = [];
      for (let i = 0; i < remoteIds.length; i += 100) {
        const ids = remoteIds.slice(i, i + 100);
        const query = new URLSearchParams({
          ids: ids.join(","),
          "tweet.fields": "public_metrics,non_public_metrics",
        });
        let res;
        try {
          res = await http.call(
            `${api}/2/tweets?${query}`,
            { headers: bearerHeader(creds.accessToken) },
            creds,
          );
        } catch (error) {
          // Private metrics are only given for posts under 30 days old; fall back to the public numbers.
          if (!(error instanceof PermanentError)) throw error;
          query.set("tweet.fields", "public_metrics");
          res = await http.call(
            `${api}/2/tweets?${query}`,
            { headers: bearerHeader(creds.accessToken) },
            creds,
          );
        }
        for (const t of res.body?.data ?? []) {
          out.push({
            remoteId: String(t.id),
            metrics: { ...(t.public_metrics ?? {}), ...(t.non_public_metrics ?? {}) },
          });
        }
      }
      return out;
    },

    async remove(creds, _target, remoteId) {
      await http.call(
        `${api}/2/tweets/${remoteId}`,
        { method: "DELETE", headers: bearerHeader(creds.accessToken) },
        creds,
      );
    },

    async followers(creds): Promise<number | null> {
      const res = await http.call(
        `${api}/2/users/me?user.fields=public_metrics`,
        {
          headers: bearerHeader(creds.accessToken),
        },
        creds,
      );
      const n = res.body?.data?.public_metrics?.followers_count;
      return typeof n === "number" ? n : null;
    },
  };
}
