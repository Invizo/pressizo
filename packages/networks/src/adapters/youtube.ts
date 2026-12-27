/**
 * YouTube adapter, Data API v3 with a resumable `videos.insert` upload. Docs read 2026-12-21 (see docs/network-apis.md):
 * developers.google.com/youtube/v3/docs/videos/insert, /guides/using_resumable_upload_protocol, /determine_quota_cost,
 * /docs/playlistItems/list, /docs/videos/list, /docs/channels/list, /docs/errors.
 */
import { authMethods } from "./base";
import { withLink } from "./counting";
import { PermanentError, TemporaryError } from "./errors";
import { bearerHeader, createHttp } from "./http";
import { NETWORK_LIMITS } from "./limits";
import type {
  AdapterDeps,
  MetricSnapshot,
  NetworkAdapter,
  PublishInput,
  PublishResult,
  RemotePost,
} from "./types";

/** The docs ask for chunks that are a multiple of 256 KiB. */
const CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_STALLS = 3;

const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

/** The first line of the text, cut to 100 characters, when the composer gave no title. */
export function titleFor(post: PublishInput): string {
  const title = (post.title ?? post.text.split("\n")[0] ?? "").trim();
  return Array.from(title).slice(0, NETWORK_LIMITS.youtube.title!.max).join("");
}

export function createYouTubeAdapter(deps: AdapterDeps): NetworkAdapter {
  const http = createHttp(deps, "YouTube");
  const api = deps.settings.apiUrl;

  return {
    network: "youtube",
    limits: NETWORK_LIMITS.youtube,
    ...authMethods("youtube", deps),

    async publish(creds, _target, post): Promise<PublishResult> {
      const video = post.media.find((m) => m.kind === "video");
      if (!video) throw new PermanentError("YouTube needs a video", 400, "content");
      const title = titleFor(post);
      if (!title) throw new PermanentError("YouTube needs a title", 400, "content");
      const bytes = await video.read();
      const auth = bearerHeader(creds.accessToken);

      // The privacy status is always sent: without it a video is public.
      const start = await http.call(
        `${api}/upload/youtube/v3/videos?${new URLSearchParams({ uploadType: "resumable", part: "snippet,status" })}`,
        {
          method: "POST",
          headers: {
            ...auth,
            "x-upload-content-length": String(bytes.length),
            "x-upload-content-type": video.mimeType,
          },
          json: {
            snippet: {
              title,
              description: Array.from(withLink(post.text, post.link?.url))
                .slice(0, NETWORK_LIMITS.youtube.description!.max)
                .join(""),
            },
            status: { privacyStatus: post.privacy ?? "private", selfDeclaredMadeForKids: false },
          },
        },
        creds,
      );
      const session = start.headers.get("location");
      if (!session)
        throw new PermanentError("YouTube did not return an upload address", start.status, "rejected");

      let offset = 0;
      let stalls = 0;
      while (true) {
        const end = Math.min(offset + CHUNK_BYTES, bytes.length);
        const res = await http.call(
          session,
          {
            method: "PUT",
            headers: {
              ...auth,
              "content-range": `bytes ${offset}-${end - 1}/${bytes.length}`,
              "content-type": video.mimeType,
            },
            bytes: bytes.slice(offset, end),
            accept: [308],
          },
          creds,
        );
        if (res.status !== 308) {
          const id = String(res.body?.id ?? "");
          if (!id)
            throw new PermanentError(
              "YouTube accepted the upload but did not return the video id",
              res.status,
              "rejected",
            );
          return { remoteId: id, url: watchUrl(id) };
        }
        // 308: the Range header says how much YouTube has; without one nothing was kept.
        const received = /bytes=0-(\d+)/.exec(res.headers.get("range") ?? "");
        const next = received ? Number(received[1]) + 1 : 0;
        stalls = next > offset ? 0 : stalls + 1;
        if (stalls >= MAX_STALLS) throw new TemporaryError("YouTube stopped accepting the upload", 308, null);
        offset = next;
      }
    },

    commentRepeatable: false,
    async comment(creds, _target, remoteId, text): Promise<string> {
      const res = await http.call(
        `${api}/youtube/v3/commentThreads?part=snippet`,
        {
          method: "POST",
          headers: bearerHeader(creds.accessToken),
          json: { snippet: { videoId: remoteId, topLevelComment: { snippet: { textOriginal: text } } } },
        },
        creds,
      );
      const id = String(res.body?.id ?? "");
      if (!id)
        throw new PermanentError(
          "YouTube accepted the comment but did not return its id",
          res.status,
          "rejected",
        );
      return id;
    },

    async findRecent(creds, target, since): Promise<RemotePost[]> {
      // The uploads playlist id is the channel id with UC replaced by UU.
      const playlist = target.externalId.replace(/^UC/, "UU");
      const query = new URLSearchParams({
        part: "snippet,contentDetails",
        playlistId: playlist,
        maxResults: "50",
      });
      const res = await http.call(
        `${api}/youtube/v3/playlistItems?${query}`,
        { headers: bearerHeader(creds.accessToken) },
        creds,
      );
      return (res.body?.items ?? [])
        .map(
          (i: {
            snippet: { publishedAt: string; title: string; resourceId?: { videoId?: string } };
            contentDetails?: { videoId?: string };
          }) => {
            const id = String(i.contentDetails?.videoId ?? i.snippet.resourceId?.videoId ?? "");
            return {
              remoteId: id,
              url: watchUrl(id),
              text: String(i.snippet.title ?? ""),
              createdAt: String(i.snippet.publishedAt),
            };
          },
        )
        .filter((p: RemotePost) => p.remoteId && Date.parse(p.createdAt) >= since.getTime());
    },

    async metrics(creds, _target, remoteIds): Promise<MetricSnapshot[]> {
      const out: MetricSnapshot[] = [];
      for (let i = 0; i < remoteIds.length; i += 50) {
        const ids = remoteIds.slice(i, i + 50);
        const query = new URLSearchParams({ part: "statistics", id: ids.join(",") });
        const res = await http.call(
          `${api}/youtube/v3/videos?${query}`,
          { headers: bearerHeader(creds.accessToken) },
          creds,
        );
        const found = new Map<string, MetricSnapshot>();
        for (const v of res.body?.items ?? []) {
          // YouTube sends counts as strings, and leaves out a count the owner hides.
          const metrics: Record<string, number> = {};
          for (const [k, val] of Object.entries(v.statistics ?? {}))
            if (Number.isFinite(Number(val))) metrics[k] = Number(val);
          found.set(String(v.id), { remoteId: String(v.id), metrics });
        }
        for (const id of ids) {
          out.push(
            found.get(id) ?? { remoteId: id, metrics: {}, unavailable: "YouTube did not return this video" },
          );
        }
      }
      return out;
    },

    async remove(creds, _target, remoteId) {
      await http.call(
        `${api}/youtube/v3/videos?${new URLSearchParams({ id: remoteId })}`,
        { method: "DELETE", headers: bearerHeader(creds.accessToken) },
        creds,
      );
    },

    async followers(creds): Promise<number | null> {
      const res = await http.call(
        `${api}/youtube/v3/channels?${new URLSearchParams({ part: "statistics", mine: "true" })}`,
        { headers: bearerHeader(creds.accessToken) },
        creds,
      );
      const stats = res.body?.items?.[0]?.statistics;
      if (!stats || stats.hiddenSubscriberCount === true) return null;
      const n = Number(stats.subscriberCount);
      return Number.isFinite(n) ? n : null;
    },
  };
}
