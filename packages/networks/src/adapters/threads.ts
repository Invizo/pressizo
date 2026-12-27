/**
 * Threads adapter. Docs read 2026-12-21 (see docs/network-apis.md): developers.facebook.com/docs/threads/posts,
 * /threads/reference/publishing, /threads/get-started/get-access-tokens-and-permissions, /threads/insights.
 * Media is fetched by Threads from a public address, so each file needs `publicUrl()`.
 */
import { authMethods } from "./base";
import { withLink } from "./counting";
import { PermanentError, TemporaryError } from "./errors";
import { graphHeaders, readInsights } from "./graph";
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

const POLL_WAITS_SECONDS = [2, 5, 10, 20, 30, 60, 60, 60, 60, 60];

export const THREADS_POST_METRICS = ["views", "likes", "replies", "reposts", "quotes", "shares"];

export function createThreadsAdapter(deps: AdapterDeps): NetworkAdapter {
  const http = createHttp(deps, "Threads");
  const api = deps.settings.apiUrl;
  const url = (path: string) => `${api}${path}`;

  async function createContainer(creds: Credentials, user: string, fields: Record<string, unknown>) {
    const res = await http.call(
      url(`/${user}/threads`),
      { method: "POST", headers: graphHeaders(creds), json: fields },
      creds,
    );
    const id = res.body?.id;
    if (!id) throw new PermanentError("Threads did not return a container id", res.status, "rejected");
    return String(id);
  }

  async function waitUntilReady(creds: Credentials, container: string): Promise<void> {
    for (const wait of POLL_WAITS_SECONDS) {
      const res = await http.call(
        url(`/${container}?fields=status,error_message`),
        { headers: graphHeaders(creds) },
        creds,
      );
      const status = String(res.body?.status ?? "");
      if (status === "FINISHED") return;
      if (status === "ERROR") {
        throw new PermanentError(
          `Threads could not process the media: ${String(res.body?.error_message ?? "processing failed")}`,
          422,
          "content",
        );
      }
      if (status === "EXPIRED")
        throw new PermanentError("Threads' upload expired before it was published", 410, "content");
      await http.sleep(wait * 1000);
    }
    throw new TemporaryError("Threads is still processing the media; the publish will be tried again", 0, 60);
  }

  const addressOf = async (media: PostMedia) => {
    if (!media.publicUrl)
      throw new PermanentError(`${media.fileName} has no public address for Threads to fetch`, 0, "content");
    return media.publicUrl();
  };
  const mediaFields = async (media: PostMedia) => ({
    ...(media.kind === "video"
      ? { media_type: "VIDEO", video_url: await addressOf(media) }
      : { media_type: "IMAGE", image_url: await addressOf(media) }),
    ...(media.altText ? { alt_text: media.altText.slice(0, 1000) } : {}),
  });

  return {
    network: "threads",
    limits: NETWORK_LIMITS.threads,
    ...authMethods("threads", deps),

    async publish(creds, target, post): Promise<PublishResult> {
      const user = target.externalId;
      // The link is in the text so it is clickable; a text-only post also asks for the link card.
      const text = withLink(post.text, post.link?.url);
      let container: string;
      if (post.media.length === 0) {
        container = await createContainer(creds, user, {
          media_type: "TEXT",
          text,
          ...(post.link ? { link_attachment: post.link.url } : {}),
        });
      } else if (post.media.length === 1) {
        container = await createContainer(creds, user, { ...(await mediaFields(post.media[0]!)), text });
      } else {
        const children: string[] = [];
        for (const media of post.media) {
          children.push(
            await createContainer(creds, user, { ...(await mediaFields(media)), is_carousel_item: true }),
          );
        }
        for (const child of children) await waitUntilReady(creds, child);
        container = await createContainer(creds, user, {
          media_type: "CAROUSEL",
          children: children.join(","),
          text,
        });
      }
      await waitUntilReady(creds, container);
      const res = await http.call(
        url(`/${user}/threads_publish`),
        { method: "POST", headers: graphHeaders(creds), json: { creation_id: container } },
        creds,
      );
      const id = String(res.body?.id ?? "");
      if (!id)
        throw new PermanentError(
          "Threads accepted the post but did not return its id",
          res.status,
          "rejected",
        );
      const detail = await http
        .call(url(`/${id}?fields=permalink`), { headers: graphHeaders(creds) }, creds)
        .catch(() => null);
      return { remoteId: id, url: detail?.body?.permalink ?? null };
    },

    commentRepeatable: false,
    async comment(creds, target, remoteId, text): Promise<string> {
      const user = target.externalId;
      const container = await createContainer(creds, user, {
        media_type: "TEXT",
        text,
        reply_to_id: remoteId,
      });
      await waitUntilReady(creds, container);
      const res = await http.call(
        url(`/${user}/threads_publish`),
        { method: "POST", headers: graphHeaders(creds), json: { creation_id: container } },
        creds,
      );
      const id = String(res.body?.id ?? "");
      if (!id)
        throw new PermanentError(
          "Threads accepted the comment but did not return its id",
          res.status,
          "rejected",
        );
      return id;
    },

    async findRecent(creds, target, since): Promise<RemotePost[]> {
      const query = new URLSearchParams({
        fields: "id,text,timestamp,permalink",
        since: String(Math.floor(since.getTime() / 1000)),
        limit: "50",
      });
      const res = await http.call(
        url(`/${target.externalId}/threads?${query}`),
        { headers: graphHeaders(creds) },
        creds,
      );
      return (res.body?.data ?? [])
        .filter((t: { timestamp: string }) => Date.parse(t.timestamp) >= since.getTime())
        .map((t: { id: string; text?: string; timestamp: string; permalink?: string }) => ({
          remoteId: String(t.id),
          url: t.permalink ?? null,
          text: String(t.text ?? ""),
          createdAt: new Date(t.timestamp).toISOString(),
        }));
    },

    async metrics(creds, _target, remoteIds): Promise<MetricSnapshot[]> {
      const out: MetricSnapshot[] = [];
      for (const id of remoteIds) {
        out.push(await readInsights(http, api, "", creds, id, THREADS_POST_METRICS, null));
      }
      return out;
    },

    async remove(creds, _target, remoteId) {
      await http.call(url(`/${remoteId}`), { method: "DELETE", headers: graphHeaders(creds) }, creds);
    },

    async followers(creds, target): Promise<number | null> {
      const res = await http.call(
        url(`/${target.externalId}/threads_insights?metric=followers_count`),
        { headers: graphHeaders(creds) },
        creds,
      );
      const n = res.body?.data?.[0]?.total_value?.value;
      return typeof n === "number" ? n : null;
    },
  };
}
